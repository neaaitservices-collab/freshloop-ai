import { cookies } from 'next/headers';
import { isMultiStoreFeatureEnabled } from '@/lib/config/featureFlags';
import { prisma } from '@/lib/db/prisma';
import type { AuthSessionUser } from '@/lib/auth/staffSnapshot';
import { staffHoldsInventoryManager } from '@/lib/auth/effectiveRoles';
import { canViewAllStoresInventorySubject } from '@/lib/auth/sharedCatalogAccess';
import { type RoleName } from '@/lib/utils/roles';
import { listStores } from '@/lib/domains/stores/storeAdmin';
import {
  isKnownStoreId,
  readActiveStoreCookieValue,
} from '@/lib/domains/stores/activeStoreCookie';

export type OperationalStoreSwitcherState = {
  show: boolean;
  stores: { id: string; name: string }[];
  activeStoreId: string | null;
  canSwitchStore: boolean;
  showAllStoresToggle: boolean;
};

const HIDDEN: OperationalStoreSwitcherState = {
  show: false,
  stores: [],
  activeStoreId: null,
  canSwitchStore: false,
  showAllStoresToggle: false,
};

export function isOperationalStoreSwitchEligible(input: {
  role: RoleName;
  extraRoles?: readonly RoleName[] | null;
  staffStoreId: string | null;
  storeCount: number;
}): boolean {
  if (input.role === 'ADMIN') return true;
  return (
    staffHoldsInventoryManager({ role: input.role, extraRoles: input.extraRoles }) &&
    input.staffStoreId === null &&
    input.storeCount >= 2
  );
}

export function operationalStoreSwitcherFlags(input: {
  role: RoleName;
  extraRoles?: readonly RoleName[] | null;
  staffStoreId: string | null;
  storeCount: number;
}): Pick<
  OperationalStoreSwitcherState,
  'show' | 'canSwitchStore' | 'showAllStoresToggle'
> {
  const multiStore = input.storeCount >= 2;
  const holdsIm = staffHoldsInventoryManager({
    role: input.role,
    extraRoles: input.extraRoles,
  });
  return {
    show: holdsIm && input.role !== 'ADMIN' && input.staffStoreId === null && multiStore,
    canSwitchStore:
      input.role === 'ADMIN' || (holdsIm && input.staffStoreId === null),
    showAllStoresToggle:
      canViewAllStoresInventorySubject({
        role: input.role,
        extraRoles: input.extraRoles,
      }) && multiStore,
  };
}

export function concreteActiveStoreId(input: {
  cookieStoreId: string | null;
  knownIds: ReadonlySet<string>;
  defaultStoreId: string | null;
}): string | null {
  if (isKnownStoreId(input.cookieStoreId, input.knownIds)) {
    return input.cookieStoreId!.trim();
  }
  return input.defaultStoreId;
}

async function readRequestCookieStoreId(): Promise<string | null> {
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

export async function loadStaffStoreId(userId: string): Promise<string | null> {
  const staff = await prisma.user.findUnique({
    where: { id: userId },
    select: { storeId: true },
  });
  return staff?.storeId ?? null;
}

export async function loadOperationalStoreSwitcherForUser(
  user: AuthSessionUser
): Promise<OperationalStoreSwitcherState> {
  try {
    const [stores, staffStoreId, cookieStoreId] = await Promise.all([
      listStores(),
      loadStaffStoreId(user.id),
      readRequestCookieStoreId(),
    ]);
    const flags = operationalStoreSwitcherFlags({
      role: user.role,
      extraRoles: user.extraRoles ?? [],
      staffStoreId,
      storeCount: stores.length,
    });
    const multiStoreUi = isMultiStoreFeatureEnabled();
    const resolvedFlags = multiStoreUi
      ? flags
      : { ...flags, show: false, showAllStoresToggle: false };
    const knownIds = new Set(stores.map((store) => store.id));
    const defaultStoreId = stores[0]?.id ?? null;
    return {
      ...resolvedFlags,
      stores: stores.map((store) => ({ id: store.id, name: store.name })),
      activeStoreId: concreteActiveStoreId({
        cookieStoreId,
        knownIds,
        defaultStoreId,
      }),
    };
  } catch {
    return HIDDEN;
  }
}
