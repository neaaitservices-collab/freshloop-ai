import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { authErrorResponse } from '@/lib/auth/http';
import { requireAdminStaff } from '@/lib/auth/guardRoute';
import { apiErrorFromUnknown } from '@/lib/domains/ai/apiError';
import { NO_STORE_HEADERS } from '@/lib/domains/http/noStoreHeaders';
import { getActiveStoreForRequest, getDefaultStoreId } from '@/lib/domains/stores/activeStore';
import { createStore, listStores, StoreAdminError } from '@/lib/domains/stores/storeAdmin';
import { prisma } from '@/lib/db/prisma';
import { parseJsonBody } from '@/lib/security/parseJsonBody';
import { assertMutationRateLimit } from '@/lib/security/rateLimit';

const createBodySchema = z.object({
  name: z.string().min(1).max(120),
  slug: z.string().min(1).max(64).optional(),
  timezone: z.string().min(1).max(80).optional(),
  hasRetailFloor: z.boolean().optional(),
  canTransferOut: z.boolean().optional(),
});

export const dynamic = 'force-dynamic';

function storeAdminErrorResponse(error: StoreAdminError) {
  return NextResponse.json(
    { success: false, error: error.message },
    { status: error.status, headers: NO_STORE_HEADERS }
  );
}

export async function GET() {
  try {
    await requireAdminStaff();
    const [stores, active] = await Promise.all([listStores(), getActiveStoreForRequest()]);
    const defaultStoreId = active.defaultStoreId ?? (await getDefaultStoreId(prisma));
    return NextResponse.json(
      {
        success: true,
        stores,
        activeStoreId: active.storeId,
        defaultStoreId,
      },
      { headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    if (error instanceof StoreAdminError) return storeAdminErrorResponse(error);
    return apiErrorFromUnknown(error, 'Stores could not be loaded.');
  }
}

export async function POST(req: NextRequest) {
  try {
    const actor = await requireAdminStaff();
    const limited = assertMutationRateLimit(actor.id, 'admin-stores-create', 20);
    if (limited) return limited;
    const body = await parseJsonBody(req, createBodySchema);
    const store = await createStore(body);
    return NextResponse.json({ success: true, store }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    if (error instanceof StoreAdminError) return storeAdminErrorResponse(error);
    return apiErrorFromUnknown(error, 'Store could not be created.');
  }
}