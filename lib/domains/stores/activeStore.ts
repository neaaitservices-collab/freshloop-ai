import { cache } from 'react';
import { cookies } from 'next/headers';
import { isMultiStoreFeatureEnabled } from '@/lib/config/featureFlags';
import { prisma } from '@/lib/db/prisma';
import { getSessionUser } from '@/lib/auth/session';
import type { RoleName } from '@/lib/utils/roles';
import { pilotInteractiveStoreId } from '@/lib/domains/stores/pilotSingleStore';
import {
  activeStoreCookieOptions,
  ACTIVE_STORE_COOKIE,
  isKnownStoreId,
  readActiveStoreCookieValue,
} from '@/lib/domains/stores/activeStoreCookie';

type StoreLookup = {
  store: {
    findFirst: (args: {
      select: { id: true };
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }];
    }) => Promise<{ id: string } | null>;
    findMany: (args: {
      select: {
        id: true;
        slug: true;
        name: true;
        timezone: true;
        hasRetailFloor: true;
        canTransferOut: true;
        createdAt: true;
      };
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }];
    }) => Promise<StoreSummary[]>;
  };
};

export type StoreSummary = {
  id: string;
  slug: string;
  name: string;
  timezone: string;
  hasRetailFloor: boolean;
  canTransferOut: boolean;
  createdAt: Date;
};

export async function getDefaultStoreId(db: StoreLookup): Promise<string | null> {
  const store = await db.store.findFirst({
    select: { id: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  return store?.id ?? null;
}

export type ResolveActiveStoreInput = {
  role: RoleName;
  extraRoles?: readonly RoleName[] | null;
  staffStoreId: string | null;
  cookieStoreId: string | null;
  paramStoreId: string | null;
  knownStores: readonly StoreSummary[];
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

export function resolveActiveStore(input: ResolveActiveStoreInput): string | null {
  const knownIds = new Set(input.knownStores.map((s) => s.id));
  if (knownIds.size === 0) return null;

  const defaultId =
    input.knownStores[0]?.id ??
    [...knownIds].sort((a, b) => a.localeCompare(b))[0] ??
    null;

  const staffValid = isKnownStoreId(input.staffStoreId, knownIds)
    ? input.staffStoreId!.trim()
    : null;

  const pilotMode = input.multiStoreFeatureEnabled === false;
  const pilotStoreId = pilotMode ? pilotInteractiveStoreId(knownIds, defaultId) : null;

  if (pilotMode && input.role === 'ADMIN' && pilotStoreId) {
    return pilotStoreId;
  }

  if (
    holdsInventoryManagerForStoreSwitch(input) &&
    staffValid === null &&
    input.knownStores.length >= 2 &&
    isKnownStoreId(input.cookieStoreId, knownIds)
  ) {
    if (pilotMode && pilotStoreId) return pilotStoreId;
    return input.cookieStoreId!.trim();
  }

  if (input.role !== 'ADMIN') {
    return staffValid ?? defaultId;
  }

  if (pilotMode && pilotStoreId) {
    return pilotStoreId;
  }

  const cookieValid = isKnownStoreId(input.cookieStoreId, knownIds)
    ? input.cookieStoreId!.trim()
    : null;
  if (cookieValid) return cookieValid;

  const paramValid = isKnownStoreId(input.paramStoreId, knownIds)
    ? input.paramStoreId!.trim()
    : null;
  if (paramValid) return paramValid;

  return staffValid ?? defaultId;
}

export type ActiveStoreContext = {
  storeId: string | null;
  store: StoreSummary | null;
  isAdmin: boolean;
  stores?: StoreSummary[];
  defaultStoreId: string | null;
};

async function loadStoreSummaries(): Promise<StoreSummary[]> {
  return prisma.store.findMany({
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
}

async function resolveActiveStoreForRequestImpl(): Promise<ActiveStoreContext> {
  const stores = await loadStoreSummaries();
  const defaultStoreId = stores[0]?.id ?? null;

  const sessionUser = await getSessionUser();
  if (!sessionUser) {
    return { storeId: defaultStoreId, store: stores[0] ?? null, isAdmin: false, defaultStoreId };
  }

  let staffStoreId: string | null = null;
  try {
    const staff = await prisma.user.findUnique({
      where: { id: sessionUser.id },
      select: { storeId: true, role: true },
    });
    staffStoreId = staff?.storeId ?? null;
  } catch {
    staffStoreId = null;
  }

  const isAdmin = sessionUser.role === 'ADMIN';

  let cookieStoreId: string | null = null;
  const paramStoreId: string | null = null;
  try {
    const jar = await cookies();
    cookieStoreId = readActiveStoreCookieValue(undefined, (name) => jar.get(name)?.value);
  } catch {
    cookieStoreId = null;
  }

  const storeId = resolveActiveStore({
    role: sessionUser.role,
    extraRoles: sessionUser.extraRoles ?? [],
    staffStoreId,
    cookieStoreId,
    paramStoreId,
    knownStores: stores,
    multiStoreFeatureEnabled: isMultiStoreFeatureEnabled(),
  });

  const store = storeId ? (stores.find((s) => s.id === storeId) ?? null) : null;

  return {
    storeId,
    store,
    isAdmin,
    stores: isAdmin ? stores : undefined,
    defaultStoreId,
  };
}

const cachedActiveStore = cache(resolveActiveStoreForRequestImpl);

export async function getActiveStoreForRequest(): Promise<ActiveStoreContext> {
  try {
    return await cachedActiveStore();
  } catch {
    const defaultStoreId = await getDefaultStoreId(prisma);
    return {
      storeId: defaultStoreId,
      store: null,
      isAdmin: false,
      defaultStoreId,
    };
  }
}

export { ACTIVE_STORE_COOKIE, activeStoreCookieOptions };