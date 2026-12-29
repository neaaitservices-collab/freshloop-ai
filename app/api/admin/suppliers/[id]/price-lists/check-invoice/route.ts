import { NextRequest, NextResponse } from 'next/server';
import { authErrorResponse } from '@/lib/auth/http';
import { requireReceivingStaff } from '@/lib/auth/guardRoute';
import { apiErrorFromUnknown } from '@/lib/domains/ai/apiError';
import {
  computeAbovePriceListAlerts,
  loadActivePriceListLines,
} from '@/lib/domains/suppliers/abovePriceList';
import { prisma } from '@/lib/db/prisma';
import { computeInvoicePriceJumps } from '@/lib/domains/receiving/receivePriceJumpAlert.server';
import { computeInvoiceUnusualPrices } from '@/lib/domains/receiving/unusualInvoicePrice';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const lineSchema = z
  .object({
    productId: z.string().trim().min(1).optional(),
    supplierCode: z.string().trim().max(64).optional(),
    lineName: z.string().trim().max(200).optional(),
    quantity: z.number().finite().nonnegative(),
    invoiceUnitCost: z.number().finite().nonnegative(),
    invoiceUnit: z.string().trim().min(1).max(32).optional(),
    createNew: z.boolean().optional(),
  })
  .strict();

const bodySchema = z
  .object({
    lines: z.array(lineSchema).max(500),
    unusualLines: z.array(lineSchema).max(500).optional(),
  })
  .strict();

const UNUSUAL_PRICE_TIMEOUT_MS = 8000;

async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Unusual price check timed out.')), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

type RouteParams = { params: Promise<{ id: string }> };

export async function POST(req: NextRequest, { params }: RouteParams) {
  try {
    await requireReceivingStaff();
    const { id: supplierId } = await params;
    const json = bodySchema.parse(await req.json());
    const listLines = await loadActivePriceListLines(prisma, supplierId);
    const productIds = [
      ...new Set(json.lines.map((line) => line.productId?.trim()).filter((id): id is string => Boolean(id))),
    ];
    const products =
      productIds.length === 0
        ? []
        : await prisma.product.findMany({
            where: { id: { in: productIds } },
            select: { id: true, name: true },
          });
    const productNames = new Map(products.map((row) => [row.id, row.name]));
    const alerts = computeAbovePriceListAlerts({
      lines: json.lines,
      listLines,
      productNames,
    });
    const { priceJumps, priceJumpThresholdPct } = await computeInvoicePriceJumps(
      json.lines.map((line) => ({
        productId: line.productId,
        invoiceUnitCost: line.invoiceUnitCost,
        lineName: line.lineName,
      }))
    );
    let unusualPrices: Awaited<ReturnType<typeof computeInvoiceUnusualPrices>> | undefined;
    let unusualPriceCheck: 'ok' | 'error' = 'ok';
    try {
      unusualPrices = await withTimeout(
        computeInvoiceUnusualPrices({
          supplierId,
          lines: json.unusualLines ?? json.lines,
          listLines,
          thresholdPct: priceJumpThresholdPct,
        }),
        UNUSUAL_PRICE_TIMEOUT_MS
      );
    } catch {
      unusualPriceCheck = 'error';
    }
    return NextResponse.json({
      success: true,
      alerts,
      hasActiveList: listLines.length > 0,
      priceJumps,
      priceJumpThresholdPct,
      unusualPriceCheck,
      ...(unusualPriceCheck === 'ok' ? { unusualPrices } : {}),
    });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    return apiErrorFromUnknown(error, 'Price list check failed.');
  }
}