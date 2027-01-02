import { NextRequest, NextResponse } from 'next/server';
import { requireAdminStaff } from '@/lib/auth/guardRoute';
import { handleApiRouteError } from '@/lib/domains/ai/apiError';
import {
  BundleRecipeError,
  createBundle,
  listBundles,
} from '@/lib/domains/bundles/bundleRecipes';
import { parseJsonBody } from '@/lib/security/parseJsonBody';
import { assertMutationRateLimit } from '@/lib/security/rateLimit';
import { bundleRecipeBodySchema } from '@/lib/security/schemas/bundleRecipe';

export const dynamic = 'force-dynamic';

function bundleRecipeErrorResponse(error: BundleRecipeError) {
  return NextResponse.json({ success: false, error: error.message }, { status: error.status });
}

export async function GET() {
  try {
    await requireAdminStaff();
    const bundles = await listBundles();
    return NextResponse.json({ success: true, bundles });
  } catch (error) {
    if (error instanceof BundleRecipeError) return bundleRecipeErrorResponse(error);
    return handleApiRouteError('GET /api/admin/bundles', error, 'Could not load FreshLoop bundles.');
  }
}

export async function POST(req: NextRequest) {
  try {
    const actor = await requireAdminStaff();
    const limited = assertMutationRateLimit(actor.id, 'admin-bundles-create', 40);
    if (limited) return limited;
    const body = await parseJsonBody(req, bundleRecipeBodySchema);
    const bundle = await createBundle(body);
    return NextResponse.json({ success: true, bundle }, { status: 201 });
  } catch (error) {
    if (error instanceof BundleRecipeError) return bundleRecipeErrorResponse(error);
    return handleApiRouteError('POST /api/admin/bundles', error, 'Could not create FreshLoop bundle.');
  }
}
