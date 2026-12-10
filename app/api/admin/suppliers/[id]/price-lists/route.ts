import { NextRequest, NextResponse } from 'next/server';
import { authErrorResponse } from '@/lib/auth/http';
import { requireManagerStaff } from '@/lib/auth/guardRoute';
import { apiErrorFromUnknown } from '@/lib/domains/ai/apiError';
import { callerStoreId } from '@/lib/domains/inventory/saleStoreScope';
import { InventoryLedgerError } from '@/lib/domains/inventory/ledger';
import { matchPriceListRows } from '@/lib/domains/suppliers/priceListMatch';
import { parsePriceListUpload } from '@/lib/domains/suppliers/priceListParse';
import { prisma } from '@/lib/db/prisma';
import { assertMutationRateLimit } from '@/lib/security/rateLimit';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const MAX_BYTES = 5 * 1024 * 1024;

const bodySchema = z
  .object({
    action: z.enum(['upload', 'activate']),
    fileName: z.string().trim().min(1).max(256),
    csvText: z.string().max(MAX_BYTES).optional(),
    fileBase64: z.string().max(MAX_BYTES * 2).optional(),
    listId: z.string().trim().max(128).optional(),
  })
  .strict();

type RouteParams = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: RouteParams) {
  try {
    await requireManagerStaff();
    const { id: supplierId } = await params;
    const rows = await prisma.supplierPriceList.findMany({
      where: { supplierId },
      orderBy: { createdAt: 'desc' },
      take: 12,
      select: {
        id: true,
        status: true,
        sourceFileName: true,
        effectiveFrom: true,
        createdAt: true,
        _count: { select: { lines: true } },
      },
    });
    return NextResponse.json({ success: true, lists: rows });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    return apiErrorFromUnknown(error, 'Price lists could not be loaded.');
  }
}

export async function POST(req: NextRequest, { params }: RouteParams) {
  try {
    const actor = await requireManagerStaff();
    const limited = assertMutationRateLimit(actor.id, 'supplier-price-list', 20);
    if (limited) return limited;
    const { id: supplierId } = await params;
    const supplier = await prisma.supplier.findUnique({ where: { id: supplierId }, select: { id: true } });
    if (!supplier) {
      return NextResponse.json({ success: false, error: 'Supplier was not found.' }, { status: 404 });
    }
    const json = bodySchema.parse(await req.json());
    if (json.action === 'upload') {
      let parsed;
      try {
        parsed = parsePriceListUpload({
          fileName: json.fileName,
          csvText: json.csvText,
          fileBase64: json.fileBase64,
        });
      } catch (cause) {
        const message = cause instanceof Error ? cause.message : 'File could not be parsed.';
        return NextResponse.json({ success: false, error: message }, { status: 400 });
      }
      if (parsed.byteLength > MAX_BYTES) {
        return NextResponse.json({ success: false, error: 'File exceeds 5 MB.' }, { status: 400 });
      }
      const matches = await matchPriceListRows(prisma, supplierId, parsed.rows);
      const matchByLine = new Map(matches.map((row) => [row.line, row]));
      const storeId = await callerStoreId(prisma);
      const list = await prisma.supplierPriceList.create({
        data: {
          storeId,
          supplierId,
          effectiveFrom: new Date(),
          uploadedBy: actor.id,
          status: 'DRAFT',
          sourceFileName: json.fileName,
          lines: {
            create: parsed.rows.map((row) => ({
              supplierSku: row.supplierSku,
              rawName: row.rawName,
              packDescription: row.packDescription,
              unitCost: row.unitCost,
              unit: row.unit,
              productId: matchByLine.get(row.line)?.productId ?? null,
            })),
          },
        },
        include: {
          lines: {
            include: { product: { select: { id: true, name: true } } },
          },
        },
      });
      return NextResponse.json({
        success: true,
        list,
        matches,
        errors: parsed.rows
          .filter((row) => row.error)
          .map((row) => ({ line: row.line, error: row.error })),
      });
    }
    if (json.action === 'activate' && json.listId) {
      const draft = await prisma.supplierPriceList.findFirst({
        where: { id: json.listId, supplierId },
        select: { id: true },
      });
      if (!draft) {
        return NextResponse.json({ success: false, error: 'Draft list was not found.' }, { status: 404 });
      }
      await prisma.$transaction([
        prisma.supplierPriceList.updateMany({
          where: { supplierId, status: 'ACTIVE' },
          data: { status: 'SUPERSEDED' },
        }),
        prisma.supplierPriceList.update({
          where: { id: json.listId },
          data: { status: 'ACTIVE' },
        }),
      ]);
      const list = await prisma.supplierPriceList.findUnique({
        where: { id: json.listId },
        include: { lines: { include: { product: { select: { id: true, name: true } } } } },
      });
      return NextResponse.json({ success: true, list });
    }
    return NextResponse.json({ success: false, error: 'Invalid action.' }, { status: 400 });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    if (error instanceof InventoryLedgerError) {
      return NextResponse.json({ success: false, error: error.message }, { status: error.statusCode });
    }
    return apiErrorFromUnknown(error, 'Price list request failed.');
  }
}