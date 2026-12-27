import { NextResponse } from 'next/server';
import { authErrorResponse } from '@/lib/auth/http';
import { AuthError, requireSessionUser } from '@/lib/auth/session';
import { hasAnyRole } from '@/lib/auth/effectiveRoles';
import type { RoleName } from '@/lib/utils/roles';

const PRICE_LIST_VIEWER_ROLES: RoleName[] = ['ADMIN', 'STORE_MANAGER', 'INVENTORY_MANAGER'];

async function requirePriceListViewer() {
  const user = await requireSessionUser();
  if (!hasAnyRole(user, PRICE_LIST_VIEWER_ROLES)) {
    throw new AuthError('Forbidden — your role cannot view supplier price lists.', 403);
  }
  return user;
}
import { PRICE_LIST_TEMPLATE_CSV } from '@/lib/domains/suppliers/priceListParse';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    await requirePriceListViewer();
    return new NextResponse(PRICE_LIST_TEMPLATE_CSV, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': 'attachment; filename="supplier-price-list-template.csv"',
      },
    });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    return NextResponse.json({ success: false, error: 'Template could not be downloaded.' }, { status: 500 });
  }
}