import { NextRequest, NextResponse } from 'next/server';
import { requireInventoryManagerStaff } from '@/lib/auth/guardRoute';
import { mergeCatalogProducts, MergeProductsError } from '@/lib/domains/catalog/mergeProducts';
import { handleApiRouteError } from '@/lib/domains/ai/apiError';
import { invalidateInventoryCaches } from '@/lib/domains/inventory/inventoryCache';
import { prisma } from '@/lib/domains/inventory/ledger';
import { parseJsonBody } from '@/lib/security/parseJsonBody';
import { assertMutationRateLimit } from '@/lib/security/rateLimit';
import { mergeProductsBodySchema } from '@/lib/security/schemas/productMerge';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    const actor = await requireInventoryManagerStaff();
    const limited = assertMutationRateLimit(actor.id, 'product-merge', 30);
    if (limited) return limited;
    const body = await parseJsonBody(req, mergeProductsBodySchema);
    const result = await mergeCatalogProducts(prisma, {
      sourceProductId: body.sourceProductId,
      targetProductId: body.targetProductId,
      actorRole: actor.role,
    });
    invalidateInventoryCaches();
    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    if (error instanceof MergeProductsError) {
      return NextResponse.json({ success: false, error: error.message }, { status: 400 });
    }
    return handleApiRouteError(
      'POST /api/inventory/products/merge',
      error,
      'Products could not be merged.'
    );
  }
}