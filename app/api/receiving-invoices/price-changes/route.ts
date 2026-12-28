import { NextRequest, NextResponse } from 'next/server';
import { authErrorResponse } from '@/lib/auth/http';
import { requireInventoryManagerStaff } from '@/lib/auth/guardRoute';
import { apiErrorFromUnknown } from '@/lib/domains/ai/apiError';
import { loadInvoicePriceChanges } from '@/lib/domains/receiving/invoicePriceChanges';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    await requireInventoryManagerStaff();
    const invoiceId = req.nextUrl.searchParams.get('invoiceId')?.trim() ?? '';
    if (!invoiceId) {
      return NextResponse.json({ success: false, error: 'invoiceId is required.' }, { status: 400 });
    }
    const payload = await loadInvoicePriceChanges(invoiceId);
    if (!payload) {
      return NextResponse.json({ success: false, error: 'Invoice not found.' }, { status: 404 });
    }
    return NextResponse.json({ success: true, ...payload });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    return apiErrorFromUnknown(error, 'Price changes could not be loaded.');
  }
}