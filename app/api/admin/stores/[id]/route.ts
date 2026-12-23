import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { authErrorResponse } from '@/lib/auth/http';
import { requireAdminStaff } from '@/lib/auth/guardRoute';
import { apiErrorFromUnknown } from '@/lib/domains/ai/apiError';
import { NO_STORE_HEADERS } from '@/lib/domains/http/noStoreHeaders';
import { StoreAdminError, updateStore } from '@/lib/domains/stores/storeAdmin';
import { parseJsonBody } from '@/lib/security/parseJsonBody';
import { assertMutationRateLimit } from '@/lib/security/rateLimit';

const patchBodySchema = z.object({
  name: z.string().min(1).max(120).optional(),
  timezone: z.string().min(1).max(80).optional(),
  hasRetailFloor: z.boolean().optional(),
  canTransferOut: z.boolean().optional(),
});

type RouteContext = { params: Promise<{ id: string }> };

export const dynamic = 'force-dynamic';

function storeAdminErrorResponse(error: StoreAdminError) {
  return NextResponse.json(
    { success: false, error: error.message },
    { status: error.status, headers: NO_STORE_HEADERS }
  );
}

export async function PATCH(req: NextRequest, context: RouteContext) {
  try {
    const actor = await requireAdminStaff();
    const limited = assertMutationRateLimit(actor.id, 'admin-stores-patch', 40);
    if (limited) return limited;
    const { id } = await context.params;
    const body = await parseJsonBody(req, patchBodySchema);
    const store = await updateStore(id, body);
    return NextResponse.json({ success: true, store }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    if (error instanceof StoreAdminError) return storeAdminErrorResponse(error);
    return apiErrorFromUnknown(error, 'Store could not be updated.');
  }
}