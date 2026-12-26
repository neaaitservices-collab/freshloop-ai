import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { z } from 'zod';
import { authErrorResponse } from '@/lib/auth/http';
import { AuthError, requireSessionUser } from '@/lib/auth/session';
import type { AuthSessionUser } from '@/lib/auth/staffSnapshot';
import { apiErrorFromUnknown } from '@/lib/domains/ai/apiError';
import { NO_STORE_HEADERS } from '@/lib/domains/http/noStoreHeaders';
import {
  activeStoreCookieOptions,
  ACTIVE_STORE_COOKIE,
  readActiveStoreCookieValue,
} from '@/lib/domains/stores/activeStoreCookie';
import {
  concreteActiveStoreId,
  isOperationalStoreSwitchEligible,
  loadStaffStoreId,
} from '@/lib/domains/stores/operationalStoreSwitch';
import { listStores } from '@/lib/domains/stores/storeAdmin';
import { prisma } from '@/lib/db/prisma';
import { parseJsonBody } from '@/lib/security/parseJsonBody';
import { assertMutationRateLimit } from '@/lib/security/rateLimit';

export const dynamic = 'force-dynamic';

const switchBodySchema = z.object({ storeId: z.string().uuid() }).strict();

type SwitchTestAuth = () => Promise<AuthSessionUser | null>;

async function requireSwitchSessionUser(): Promise<AuthSessionUser> {
  if (process.env.NODE_ENV !== 'production') {
    const hook = (
      globalThis as { __freshloopOperationalStoreSwitchTestAuth?: SwitchTestAuth | null }
    ).__freshloopOperationalStoreSwitchTestAuth;
    if (typeof hook === 'function') {
      const user = await hook();
      if (!user) {
        throw new AuthError('Unauthorized — sign in required.', 401);
      }
      return user;
    }
  }
  return requireSessionUser();
}

async function readCookieStoreId(): Promise<string | null> {
  if (process.env.NODE_ENV !== 'production') {
    const bag = globalThis as { __freshloopActiveStoreCookieTest?: string | null };
    if ('__freshloopActiveStoreCookieTest' in bag) {
      return bag.__freshloopActiveStoreCookieTest ?? null;
    }
  }
  try {
    const jar = await cookies();
    return readActiveStoreCookieValue(undefined, (name) => jar.get(name)?.value);
  } catch {
    return null;
  }
}

async function loadEligibleActor(): Promise<{
  actor: AuthSessionUser;
  stores: { id: string; name: string }[];
}> {
  const actor = await requireSwitchSessionUser();
  const [stores, staffStoreId] = await Promise.all([
    listStores(),
    loadStaffStoreId(actor.id),
  ]);
  if (
    !isOperationalStoreSwitchEligible({
      role: actor.role,
      extraRoles: actor.extraRoles ?? [],
      staffStoreId,
      storeCount: stores.length,
    })
  ) {
    throw new AuthError('Forbidden — your role cannot switch stores.', 403);
  }
  return {
    actor,
    stores: stores.map((store) => ({ id: store.id, name: store.name })),
  };
}

export async function GET() {
  try {
    const { stores } = await loadEligibleActor();
    const knownIds = new Set(stores.map((store) => store.id));
    const defaultStoreId = stores[0]?.id ?? null;
    const cookieStoreId = await readCookieStoreId();
    const activeStoreId = concreteActiveStoreId({
      cookieStoreId,
      knownIds,
      defaultStoreId,
    });
    return NextResponse.json(
      {
        success: true,
        activeStoreId,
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
    const { actor, stores } = await loadEligibleActor();
    const limited = assertMutationRateLimit(actor.id, 'stores-active', 60);
    if (limited) return limited;
    const body = await parseJsonBody(req, switchBodySchema);
    const known = stores.some((store) => store.id === body.storeId);
    const exists = known
      ? true
      : Boolean(
          await prisma.store.findUnique({
            where: { id: body.storeId },
            select: { id: true },
          })
        );
    if (!exists) {
      return NextResponse.json(
        { success: false, error: 'Store not found.' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }
    const res = NextResponse.json(
      { success: true, activeStoreId: body.storeId },
      { headers: NO_STORE_HEADERS }
    );
    res.cookies.set(ACTIVE_STORE_COOKIE, body.storeId, activeStoreCookieOptions());
    return res;
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    return apiErrorFromUnknown(error, 'Active store could not be switched.');
  }
}
