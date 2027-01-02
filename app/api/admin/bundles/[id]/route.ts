import { NextRequest, NextResponse } from 'next/server';
import { requireAdminStaff } from '@/lib/auth/guardRoute';
import { handleApiRouteError } from '@/lib/domains/ai/apiError';
import { BundleRecipeError, updateBundle } from '@/lib/domains/bundles/bundleRecipes';
import { parseJsonBody } from '@/lib/security/parseJsonBody';
import { assertMutationRateLimit } from '@/lib/security/rateLimit';
import {
  bundleRecipeIdSchema,
  bundleRecipeUpdateBodySchema,
} from '@/lib/security/schemas/bundleRecipe';

export const dynamic = 'force-dynamic';

type RouteContext = { params: Promise<{ id: string }> };

function bundleRecipeErrorResponse(error: BundleRecipeError) {
  return NextResponse.json({ success: false, error: error.message }, { status: error.status });
}

export async function PATCH(req: NextRequest, context: RouteContext) {
  try {
    const actor = await requireAdminStaff();
    const limited = assertMutationRateLimit(actor.id, 'admin-bundles-update', 40);
    if (limited) return limited;
    const { id: rawId } = await context.params;
    const id = bundleRecipeIdSchema.parse(rawId);
    const body = await parseJsonBody(req, bundleRecipeUpdateBodySchema);
    const bundle = await updateBundle(id, body);
    return NextResponse.json({ success: true, bundle });
  } catch (error) {
    if (error instanceof BundleRecipeError) return bundleRecipeErrorResponse(error);
    return handleApiRouteError(
      'PATCH /api/admin/bundles/[id]',
      error,
      'Could not update FreshLoop bundle.'
    );
  }
}
