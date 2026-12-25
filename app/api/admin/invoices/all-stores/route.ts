import { NextResponse } from 'next/server';
import { authErrorResponse } from '@/lib/auth/http';
import { requireAdminStaff } from '@/lib/auth/guardRoute';
import { apiErrorFromUnknown } from '@/lib/domains/ai/apiError';
import { NO_STORE_HEADERS } from '@/lib/domains/http/noStoreHeaders';
import {
  loadAllStoresInvoiceList,
  type AllStoresInvoiceListFilters,
} from '@/lib/domains/receiving/allStoresInvoiceList';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  try {
    const staff = await requireAdminStaff();
    const url = new URL(req.url);
    const statusRaw = url.searchParams.get('status');
    const status: AllStoresInvoiceListFilters['status'] =
      statusRaw === 'queue' || statusRaw === 'received' ? statusRaw : 'all';
    const payload = await loadAllStoresInvoiceList(staff.id, {
      storeId: url.searchParams.get('store'),
      status,
      search: url.searchParams.get('q'),
    });
    return NextResponse.json({ success: true, ...payload }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    return apiErrorFromUnknown(error, 'All-stores invoices could not be read.');
  }
}