import { NextRequest, NextResponse } from 'next/server';
import { requireAdminStaff } from '@/lib/auth/guardRoute';
import { handleApiRouteError } from '@/lib/domains/ai/apiError';
import { searchBundleComponents } from '@/lib/domains/bundles/bundleRecipes';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    await requireAdminStaff();
    const q = req.nextUrl.searchParams.get('q') ?? '';
    const products = await searchBundleComponents(q);
    return NextResponse.json({ success: true, products });
  } catch (error) {
    return handleApiRouteError(
      'GET /api/admin/bundles/component-search',
      error,
      'Could not search FreshLoop bundle components.'
    );
  }
}
