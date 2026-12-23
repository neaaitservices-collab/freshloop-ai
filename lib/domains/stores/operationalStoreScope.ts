import { cache } from 'react';
import { cookies } from 'next/headers';
import { prisma } from '@/lib/db/prisma';
import { getSessionUser } from '@/lib/auth/session';
import type { RoleName } from '@/lib/utils/roles';
import {
  getActiveStoreForRequest,
  getDefaultStoreId,
  resolveActiveStore,
  type StoreSummary,
} from '@/lib/domains/stores/activeStore';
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
  staffStoreId: string | null;
  activeStoreId: string | null;
  knownStores: readonly StoreSummary[];
  defaultStoreId: string;
};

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

  let storeId: string;
  if (input.role !== 'ADMIN') {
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

  const sessionUser = await getSessionUser();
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

  let activeStoreId: string | null = null;
  try {
    const ctx = await getActiveStoreForRequest();
    activeStoreId = ctx.storeId;
  } catch {
    let cookieStoreId: string | null = null;
    try {
      const jar = await cookies();
      cookieStoreId = readActiveStoreCookieValue(undefined, (name) => jar.get(name)?.value);
    } catch {
      cookieStoreId = null;
    }
    activeStoreId = resolveActiveStore({
      role: sessionUser.role,
      staffStoreId,
      cookieStoreId,
      paramStoreId: null,
      knownStores: stores,
    });
  }

  return resolveOperationalStore({
    role: sessionUser.role,
    staffStoreId,
    activeStoreId,
    knownStores: stores,
    defaultStoreId,
  });
}

const cachedOperationalStore = cache(resolveOperationalStoreForRequestImpl);

/** One concrete store for operational reads; never throws. */
export async function getOperationalStoreForRequest(): Promise<OperationalStoreScope> {
  try {
    return await cachedOperationalStore();
  } catch {
    const defaultStoreId = (await getDefaultStoreId(prisma)) ?? '';
    return {
      storeId: defaultStoreId,
      defaultStoreId,
      isDefaultStore: true,
      multiStore: false,
    };
  }
}

export { ACTIVE_STORE_COOKIE };