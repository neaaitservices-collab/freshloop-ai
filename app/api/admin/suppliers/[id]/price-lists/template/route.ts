import { NextResponse } from 'next/server';
import { authErrorResponse } from '@/lib/auth/http';
import { requireManagerStaff } from '@/lib/auth/guardRoute';
import { PRICE_LIST_TEMPLATE_CSV } from '@/lib/domains/suppliers/priceListParse';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    await requireManagerStaff();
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