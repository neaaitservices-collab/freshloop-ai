import { NextRequest, NextResponse } from 'next/server';
import { requireKitchenStaff } from '@/lib/auth/guardRoute';
import { authErrorResponse } from '@/lib/auth/http';
import { apiError, apiErrorFromUnknown } from '@/lib/domains/ai/apiError';
import { RecipeDepartmentError } from '@/lib/domains/manufacturing/recipeCatalogProduct';
import {
  loadPrepIngredientOptions,
  resolveInventoryStoreId,
} from '@/lib/domains/manufacturing/prepIngredientOptions';
import { getOperationalStoreForRequest } from '@/lib/domains/stores/operationalStoreScope';
import { productIdSchema } from '@/lib/security/schemas/common';

export const dynamic = 'force-dynamic';

const MAX_INCLUDED_PRODUCTS = 100;

function includedProductIds(raw: string | null): string[] | { error: string } {
  if (!raw?.trim()) return [];
  const parts = raw.split(',');
  if (parts.length > MAX_INCLUDED_PRODUCTS) {
    return { error: 'Too many saved ingredients.' };
  }
  const ids: string[] = [];
  for (const part of parts) {
    const parsed = productIdSchema.safeParse(part);
    if (!parsed.success) return { error: 'Invalid ingredient id.' };
    ids.push(parsed.data);
  }
  return ids;
}

export async function GET(req: NextRequest) {
  try {
    await requireKitchenStaff();
    const department = req.nextUrl.searchParams.get('department')?.trim() ?? '';
    if (!department) return apiError('Choose a catalog department.', 400);

    const include = includedProductIds(req.nextUrl.searchParams.get('include'));
    if (!Array.isArray(include)) return apiError(include.error, 400);

    const scope = await getOperationalStoreForRequest();
    const storeId = scope.multiStore ? scope.storeId : await resolveInventoryStoreId();
    const result = await loadPrepIngredientOptions({
      department,
      includeProductIds: include,
      storeId,
      operationalScope: scope,
    });
    return NextResponse.json({ success: true, ...result });
  } catch (error: unknown) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    if (error instanceof RecipeDepartmentError) {
      return apiError(error.message, error.statusCode);
    }
    return apiErrorFromUnknown(error, 'Could not load prep ingredients.');
  }
}
