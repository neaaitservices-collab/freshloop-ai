import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { authErrorResponse } from '@/lib/auth/http';
import { requireAdminStaff } from '@/lib/auth/guardRoute';
import { apiErrorFromUnknown } from '@/lib/domains/ai/apiError';
import { NO_STORE_HEADERS } from '@/lib/domains/http/noStoreHeaders';
import {
  activeStoreCookieOptions,
  ACTIVE_STORE_COOKIE,
} from '@/lib/domains/stores/activeStoreCookie';
import { getActiveStoreForRequest } from '@/lib/domains/stores/activeStore';
import { listStores } from '@/lib/domains/stores/storeAdmin';
import { prisma } from '@/lib/db/prisma';
import { parseJsonBody } from '@/lib/security/parseJsonBody';
import { assertMutationRateLimit } from '@/lib/security/rateLimit';

const switchBodySchema = z.object({
  storeId: z.string().uuid(),
});

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    await requireAdminStaff();
    const [stores, active] = await Promise.all([listStores(), getActiveStoreForRequest()]);
    return NextResponse.json(
      {
        success: true,
        activeStoreId: active.storeId,
        activeStore: active.store,
        stores,
      },
      { headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    return apiErrorFromUnknown(error, 'Active store could not be loaded.');
  }
}

export async function POST(req: NextRequest) {
  try {
    const actor = await requireAdminStaff();
    const limited = assertMutationRateLimit(actor.id, 'admin-stores-active', 60);
    if (limited) return limited;
    const body = await parseJsonBody(req, switchBodySchema);
    const exists = await prisma.store.findUnique({
      where: { id: body.storeId },
      select: { id: true },
    });
    if (!exists) {
      return NextResponse.json(
        { success: false, error: 'Store not found.' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }
    const res = NextResponse.json({ success: true, activeStoreId: body.storeId }, { headers: NO_STORE_HEADERS });
    res.cookies.set(ACTIVE_STORE_COOKIE, body.storeId, activeStoreCookieOptions());
    return res;
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    return apiErrorFromUnknown(error, 'Active store could not be switched.');
  }
}