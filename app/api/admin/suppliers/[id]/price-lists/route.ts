import { NextRequest, NextResponse } from 'next/server';
import { authErrorResponse } from '@/lib/auth/http';
import { requireManagerStaff } from '@/lib/auth/guardRoute';
import { apiErrorFromUnknown } from '@/lib/domains/ai/apiError';
import { callerStoreId } from '@/lib/domains/inventory/saleStoreScope';
import { parsePriceListCsv } from '@/lib/domains/suppliers/priceListParse';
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
    listId: z.string().trim().max(128).optional(),
  })
  .strict();

type RouteParams = { params: Promise<{ id: string }> };

export async function POST(req: NextRequest, { params }: RouteParams) {
  try {
    const actor = await requireManagerStaff();
    const limited = assertMutationRateLimit(actor.id, 'supplier-price-list', 20);
    if (limited) return limited;
    const { id: supplierId } = await params;
    const json = bodySchema.parse(await req.json());
    if (json.action === 'upload') {
      if (!json.csvText) {
        return NextResponse.json({ success: false, error: 'csvText is required.' }, { status: 400 });
      }
      if (Buffer.byteLength(json.csvText, 'utf8') > MAX_BYTES) {
        return NextResponse.json({ success: false, error: 'File exceeds 5 MB.' }, { status: 400 });
      }
      const parsed = parsePriceListCsv(json.csvText);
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
            create: parsed.map((row) => ({
              supplierSku: row.supplierSku,
              rawName: row.rawName,
              packDescription: row.packDescription,
              unitCost: row.unitCost,
              unit: row.unit,
            })),
          },
        },
        include: { lines: true },
      });
      return NextResponse.json({
        success: true,
        list,
        errors: parsed.filter((row) => row.error).map((row) => ({ line: row.line, error: row.error })),
      });
    }
    if (json.action === 'activate' && json.listId) {
      await prisma.supplierPriceList.updateMany({
        where: { supplierId, status: 'ACTIVE' },
        data: { status: 'SUPERSEDED' },
      });
      const list = await prisma.supplierPriceList.update({
        where: { id: json.listId },
        data: { status: 'ACTIVE' },
        include: { lines: true },
      });
      return NextResponse.json({ success: true, list });
    }
    return NextResponse.json({ success: false, error: 'Invalid action.' }, { status: 400 });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    return apiErrorFromUnknown(error, 'Price list request failed.');
  }
}