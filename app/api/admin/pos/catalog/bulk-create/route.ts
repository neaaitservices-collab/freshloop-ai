import { Department } from '@prisma/client';
import { NextRequest, NextResponse } from 'next/server';
import { requireAdminStaff } from '@/lib/auth/guardRoute';
import { posStoreIdForAdminRequest } from '@/lib/domains/pos/operationalPosStore';
import { prisma } from '@/lib/db/prisma';
import { getCallerSquareConnection } from '@/lib/domains/pos/connections';
import { bulkCreatePosCatalogForStore } from '@/lib/domains/pos/catalogBulkCreate';
import { handleApiRouteError } from '@/lib/domains/ai/apiError';
import { parseJsonBody } from '@/lib/security/parseJsonBody';
import { posCatalogBulkCreateBodySchema } from '@/lib/security/schemas/posConnector';
import { assertMutationRateLimit } from '@/lib/security/rateLimit';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    const actor = await requireAdminStaff();
    const limited = assertMutationRateLimit(actor.id, 'pos-catalog-bulk-create', 6);
    if (limited) return limited;
    const body = await parseJsonBody(req, posCatalogBulkCreateBodySchema);
    const connection = await getCallerSquareConnection();
    if (!connection) {
      return NextResponse.json({ success: false, error: 'Square is not connected.' }, { status: 400 });
    }
    const storeId = await posStoreIdForAdminRequest();
    const fallbackDepartment = body.fallbackDepartment ?? Department.UNCATEGORIZED;

    const activeProducts = await prisma.product.count({
      where: { catalogActive: true, mergedIntoId: null },
    });
    if (body.mode === 'import_all' && activeProducts > 0) {
      return NextResponse.json(
        { success: false, error: 'Catalog is not empty. Use Create all unmatched.' },
        { status: 400 }
      );
    }

    const result = await bulkCreatePosCatalogForStore({
      storeId,
      staffId: actor.id,
      mode: body.mode,
      fallbackDepartment,
      dryRun: body.dryRun === true,
    });
    return NextResponse.json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    if (message === 'Catalog is not empty. Use Create all unmatched.') {
      return NextResponse.json({ success: false, error: message }, { status: 400 });
    }
    return handleApiRouteError('POST /api/admin/pos/catalog/bulk-create', error, 'Bulk catalog import failed.');
  }
}