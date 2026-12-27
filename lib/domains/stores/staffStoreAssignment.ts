import { prisma } from '@/lib/db/prisma';
import { isKnownStoreId } from '@/lib/domains/stores/activeStoreCookie';
import type { OperationalStoreScope } from '@/lib/domains/stores/operationalStoreScope';
import type { StoreSummary } from '@/lib/domains/stores/activeStore';
import type { RoleName, StaffUser } from '@/lib/utils/roles';

export type StaffStoreRow = {
  id: string;
  storeId: string | null;
  role: RoleName;
};

export async function loadStaffStoreIds(
  userIds: readonly string[]
): Promise<Map<string, string | null>> {
  if (userIds.length === 0) return new Map();
  const rows = await prisma.user.findMany({
    where: { id: { in: [...userIds] } },
    select: { id: true, storeId: true },
  });
  return new Map(rows.map((r) => [r.id, r.storeId]));
}

export function staffEffectiveStoreId(
  storeId: string | null,
  defaultStoreId: string,
  knownIds: ReadonlySet<string>
): string {
  if (storeId && isKnownStoreId(storeId, knownIds)) return storeId.trim();
  return defaultStoreId;
}

export function isStaffInOperationalStore(
  staff: StaffStoreRow,
  scope: OperationalStoreScope,
  knownIds: ReadonlySet<string>
): boolean {
  if (!scope.multiStore) return true;
  if (staff.role === 'ADMIN') return true;
  const effective = staffEffectiveStoreId(staff.storeId, scope.defaultStoreId, knownIds);
  return effective === scope.storeId;
}

export function attachStaffStores(
  users: StaffUser[],
  storeByUserId: Map<string, string | null>,
  stores: readonly StoreSummary[],
  multiStore: boolean
): StaffUser[] {
  if (!multiStore) return users;
  const nameById = new Map(stores.map((s) => [s.id, s.name]));
  const knownIds = new Set(stores.map((s) => s.id));
  const defaultId = stores[0]?.id ?? '';
  return users.map((user) => {
    const raw = storeByUserId.get(user.id) ?? null;
    const holdsInventoryManager =
      user.role === 'INVENTORY_MANAGER' ||
      (user.extraRoles ?? []).includes('INVENTORY_MANAGER');
    const keepsNullStore = user.role === 'ADMIN' || holdsInventoryManager;
    const storeId =
      raw && isKnownStoreId(raw, knownIds) ? raw.trim() : keepsNullStore ? raw : defaultId;
    const resolvedStoreId = keepsNullStore ? raw : storeId;
    const storeName = resolvedStoreId
      ? (nameById.get(resolvedStoreId) ?? null)
      : holdsInventoryManager
        ? 'All stores'
        : null;
    return {
      ...user,
      storeId: resolvedStoreId,
      storeName,
    };
  });
}

export function resolveStaffStoreForCreate(input: {
  actorRole: RoleName;
  bodyStoreId: string | null | undefined;
  actorStaffStoreId: string | null;
  knownStores: readonly StoreSummary[];
  defaultStoreId: string;
}): string | null {
  const knownIds = new Set(input.knownStores.map((s) => s.id));
  if (input.knownStores.length < 2) {
    if (input.actorRole === 'ADMIN') return input.bodyStoreId ?? null;
    return input.defaultStoreId;
  }
  if (input.actorRole !== 'ADMIN') {
    return staffEffectiveStoreId(
      input.actorStaffStoreId,
      input.defaultStoreId,
      knownIds
    );
  }
  if (input.bodyStoreId === undefined || input.bodyStoreId === null) {
    return input.defaultStoreId;
  }
  return input.bodyStoreId;
}

export async function setStaffStore(userId: string, storeId: string | null): Promise<void> {
  await prisma.user.update({
    where: { id: userId },
    data: { storeId },
  });
}

export function listStoresForStaffUi(stores: readonly StoreSummary[]): { id: string; name: string }[] {
  return stores.map((s) => ({ id: s.id, name: s.name }));
}