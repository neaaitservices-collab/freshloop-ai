import { NextResponse } from 'next/server';
import { authErrorResponse } from '@/lib/auth/http';
import { requireAllStoresInventoryViewer } from '@/lib/auth/guardRoute';
import { apiErrorFromUnknown } from '@/lib/domains/ai/apiError';
import { NO_STORE_HEADERS } from '@/lib/domains/http/noStoreHeaders';
import {
  loadAllStoresCondensedInventory,
  type AllStoresCondensedInventoryFilters,
} from '@/lib/domains/stats/allStoresCondensedInventory';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  try {
    await requireAllStoresInventoryViewer();
    const url = new URL(req.url);
    const statusRaw = url.searchParams.get('status');
    const status: AllStoresCondensedInventoryFilters['status'] =
      statusRaw === 'low' || statusRaw === 'expiring' ? statusRaw : 'all';
    const payload = await loadAllStoresCondensedInventory({
      department: url.searchParams.get('department'),
      status,
      search: url.searchParams.get('q'),
    });
    return NextResponse.json({ success: true, ...payload }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    return apiErrorFromUnknown(error, 'All-stores inventory could not be read.');
  }
}
