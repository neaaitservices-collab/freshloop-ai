import { cache } from 'react';
import { cookies } from 'next/headers';
import { isMultiStoreFeatureEnabled } from '@/lib/config/featureFlags';
import { prisma } from '@/lib/db/prisma';
import { getSessionUser } from '@/lib/auth/session';
import { pilotInteractiveStoreId } from '@/lib/domains/stores/pilotSingleStore';
import type { AuthSessionUser } from '@/lib/auth/staffSnapshot';
import type { RoleName } from '@/lib/utils/roles';
import { getDefaultStoreId, resolveActiveStore, type StoreSummary } from '@/lib/domains/stores/activeStore';
import {
  readActiveStoreCookieValue,
  ACTIVE_STORE_COOKIE,
} from '@/lib/domains/stores/activeStoreCookie';

export type OperationalStoreScope = {
  storeId: string;
  defaultStoreId: string;
  isDefaultStore: boolean;
  multiStore: boolean;
};

export type ResolveOperationalStoreInput = {
  role: RoleName;
  extraRoles?: readonly RoleName[] | null;
  staffStoreId: string | null;
  activeStoreId: string | null;
  knownStores: readonly StoreSummary[];
  defaultStoreId: string;
  multiStoreFeatureEnabled?: boolean;
};

function holdsInventoryManagerForStoreSwitch(input: {
  role: RoleName;
  extraRoles?: readonly RoleName[] | null;
}): boolean {
  if (input.role === 'ADMIN') return false;
  return (
    input.role === 'INVENTORY_MANAGER' ||
    (input.extraRoles ?? []).includes('INVENTORY_MANAGER')
  );
}

export function resolveOperationalStore(input: ResolveOperationalStoreInput): OperationalStoreScope {
  const known = input.knownStores;
  const defaultStoreId = input.defaultStoreId;
  const multiStore = known.length >= 2;

  if (known.length === 0) {
    return {
      storeId: defaultStoreId,
      defaultStoreId,
      isDefaultStore: true,
      multiStore: false,
    };
  }

  const knownIds = new Set(known.map((s) => s.id));
  const staffValid =
    input.staffStoreId && knownIds.has(input.staffStoreId.trim())
      ? input.staffStoreId.trim()
      : null;

  const pilotMode = input.multiStoreFeatureEnabled === false;
  const pilotStoreId = pilotMode
    ? pilotInteractiveStoreId(knownIds, defaultStoreId)
    : null;

  let storeId: string;
  if (pilotMode && input.role === 'ADMIN' && pilotStoreId) {
    storeId = pilotStoreId;
  } else if (
    pilotMode &&
    holdsInventoryManagerForStoreSwitch(input) &&
    staffValid === null &&
    multiStore &&
    pilotStoreId
  ) {
    storeId = pilotStoreId;
  } else if (
    holdsInventoryManagerForStoreSwitch(input) &&
    staffValid === null &&
    multiStore &&
    input.activeStoreId &&
    knownIds.has(input.activeStoreId.trim())
  ) {
    storeId = input.activeStoreId.trim();
  } else if (input.role !== 'ADMIN') {
    storeId = staffValid ?? defaultStoreId;
  } else {
    const activeValid =
      input.activeStoreId && knownIds.has(input.activeStoreId.trim())
        ? input.activeStoreId.trim()
        : null;
    storeId = activeValid ?? staffValid ?? defaultStoreId;
  }

  if (!knownIds.has(storeId)) {
    storeId = defaultStoreId;
  }

  return {
    storeId,
    defaultStoreId,
    isDefaultStore: storeId === defaultStoreId,
    multiStore,
  };
}

async function loadKnownStores(): Promise<{ stores: StoreSummary[]; defaultStoreId: string }> {
  const stores = await prisma.store.findMany({
    select: {
      id: true,
      slug: true,
      name: true,
      timezone: true,
      hasRetailFloor: true,
      canTransferOut: true,
      createdAt: true,
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  const defaultStoreId = stores[0]?.id ?? (await getDefaultStoreId(prisma)) ?? '';
  return { stores, defaultStoreId };
}

type OperationalScopeTestAuth = () => Promise<AuthSessionUser | null>;

function operationalScopeTestAuth(): OperationalScopeTestAuth | null {
  if (process.env.NODE_ENV === 'production') return null;
  const hook = (
    globalThis as { __freshloopOperationalScopeTestAuth?: OperationalScopeTestAuth | null }
  ).__freshloopOperationalScopeTestAuth;
  return typeof hook === 'function' ? hook : null;
}

function operationalScopeTestCookie(): string | null | undefined {
  if (process.env.NODE_ENV === 'production') return undefined;
  const bag = globalThis as { __freshloopActiveStoreCookieTest?: string | null };
  if (!('__freshloopActiveStoreCookieTest' in bag)) return undefined;
  return bag.__freshloopActiveStoreCookieTest ?? null;
}

async function resolveOperationalStoreForRequestImpl(): Promise<OperationalStoreScope> {
  const { stores, defaultStoreId } = await loadKnownStores();
  if (!defaultStoreId) {
    return {
      storeId: '',
      defaultStoreId: '',
      isDefaultStore: true,
      multiStore: false,
    };
  }

  let sessionUser: Awaited<ReturnType<typeof getSessionUser>> = null;
  try {
    const hooked = operationalScopeTestAuth();
    sessionUser = hooked ? await hooked() : await getSessionUser();
  } catch {
    sessionUser = null;
  }
  if (!sessionUser) {
    return resolveOperationalStore({
      role: 'STORE_MANAGER',
      staffStoreId: null,
      activeStoreId: null,
      knownStores: stores,
      defaultStoreId,
    });
  }

  let staffStoreId: string | null = null;
  try {
    const staff = await prisma.user.findUnique({
      where: { id: sessionUser.id },
      select: { storeId: true },
    });
    staffStoreId = staff?.storeId ?? null;
  } catch {
    staffStoreId = null;
  }

  let cookieStoreId: string | null = null;
  const testCookie = operationalScopeTestCookie();
  if (testCookie !== undefined) {
    cookieStoreId = testCookie;
  } else {
    try {
      const jar = await cookies();
      cookieStoreId = readActiveStoreCookieValue(undefined, (name) => jar.get(name)?.value);
    } catch {
      cookieStoreId = null;
    }
  }
  const extraRoles = sessionUser.extraRoles ?? [];
  const multiStoreFeatureEnabled = isMultiStoreFeatureEnabled();
  const activeStoreId = resolveActiveStore({
    role: sessionUser.role,
    extraRoles,
    staffStoreId,
    cookieStoreId,
    paramStoreId: null,
    knownStores: stores,
    multiStoreFeatureEnabled,
  });

  return resolveOperationalStore({
    role: sessionUser.role,
    extraRoles,
    staffStoreId,
    activeStoreId,
    knownStores: stores,
    defaultStoreId,
    multiStoreFeatureEnabled,
  });
}

const cachedOperationalStore = cache(resolveOperationalStoreForRequestImpl);

/** One concrete store for operational reads. Store lookup errors propagate (fail closed). */
export async function getOperationalStoreForRequest(): Promise<OperationalStoreScope> {
  return cachedOperationalStore();
}

export { ACTIVE_STORE_COOKIE };