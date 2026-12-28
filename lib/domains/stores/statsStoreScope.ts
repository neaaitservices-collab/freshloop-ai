import { cache } from 'react';
import { Prisma } from '@prisma/client';
import { cookies } from 'next/headers';
import { isMultiStoreFeatureEnabled } from '@/lib/config/featureFlags';
import { prisma } from '@/lib/db/prisma';
import { getSessionUser } from '@/lib/auth/session';
import { pilotInteractiveStoreId } from '@/lib/domains/stores/pilotSingleStore';
import type { RoleName } from '@/lib/utils/roles';
import { getDefaultStoreId, type StoreSummary } from '@/lib/domains/stores/activeStore';
import {
  ACTIVE_STORE_COOKIE,
  isKnownStoreId,
  readActiveStoreCookieValue,
} from '@/lib/domains/stores/activeStoreCookie';

export type StatsStoreScope =
  | { kind: 'all' }
  | { kind: 'store'; storeId: string; isDefaultStore: boolean };

export type ResolveStatsStoreScopeInput = {
  role: RoleName;
  staffStoreId: string | null;
  cookieStoreId: string | null;
  knownStores: readonly StoreSummary[];
  defaultStoreId: string | null;
  multiStoreFeatureEnabled?: boolean;
};

export function statsScopeCacheKey(scope?: StatsStoreScope): string {
  if (!scope || scope.kind === 'all') return 'all';
  return `store:${scope.storeId}`;
}

export function statsScopeResponseValue(scope: StatsStoreScope): 'all' | string {
  return scope.kind === 'all' ? 'all' : scope.storeId;
}

export function resolveStatsStoreScope(input: ResolveStatsStoreScopeInput): StatsStoreScope {
  const known = input.knownStores;
  if (known.length === 0 || known.length === 1) {
    return { kind: 'all' };
  }

  const knownIds = new Set(known.map((s) => s.id));
  const defaultId = input.defaultStoreId ?? known[0]?.id ?? null;

  const toStoreScope = (storeId: string): StatsStoreScope => ({
    kind: 'store',
    storeId,
    isDefaultStore: defaultId !== null && storeId === defaultId,
  });

  if (input.role !== 'ADMIN') {
    const staffId = isKnownStoreId(input.staffStoreId, knownIds)
      ? input.staffStoreId!.trim()
      : null;
    return toStoreScope(staffId ?? defaultId ?? known[0]!.id);
  }

  if (input.multiStoreFeatureEnabled === false) {
    const pilotId = pilotInteractiveStoreId(knownIds, defaultId);
    const storeId = pilotId ?? defaultId ?? known[0]!.id;
    return toStoreScope(storeId);
  }

  const cookie = input.cookieStoreId?.trim() ?? '';
  if (cookie === 'all') {
    return { kind: 'all' };
  }
  if (isKnownStoreId(cookie, knownIds)) {
    return toStoreScope(cookie);
  }

  const staffId = isKnownStoreId(input.staffStoreId, knownIds)
    ? input.staffStoreId!.trim()
    : null;
  if (staffId) return toStoreScope(staffId);
  if (defaultId) return toStoreScope(defaultId);
  return { kind: 'all' };
}

function storeIdPredicateSql(alias: string, storeId: string, includeNull: boolean): Prisma.Sql {
  const col = Prisma.raw(`${alias}."store_id"`);
  if (includeNull) {
    return Prisma.sql`AND (${col} = ${storeId} OR ${col} IS NULL)`;
  }
  return Prisma.sql`AND ${col} = ${storeId}`;
}

function storeIdJoinPredicate(alias: string, storeId: string, includeNull: boolean): Prisma.Sql {
  const col = Prisma.raw(`${alias}."store_id"`);
  if (includeNull) {
    return Prisma.sql`(${col} = ${storeId} OR ${col} IS NULL)`;
  }
  return Prisma.sql`${col} = ${storeId}`;
}

/** Half-open SQL fragment for Inventory_Transactions (and aliased ledger tables). */
export function statsStoreSql(scope: StatsStoreScope | undefined, alias: string): Prisma.Sql {
  if (!scope || scope.kind === 'all') return Prisma.empty;
  return storeIdPredicateSql(alias, scope.storeId, scope.isDefaultStore);
}

/** Predicate for JOIN ON (no leading AND). */
export function statsStoreJoinOn(scope: StatsStoreScope | undefined, alias: string): Prisma.Sql {
  if (!scope || scope.kind === 'all') return Prisma.sql`TRUE`;
  return storeIdJoinPredicate(alias, scope.storeId, scope.isDefaultStore);
}

/** count_sessions store filter in raw SQL. */
export function statsCountSessionSql(scope: StatsStoreScope | undefined, alias = 'cs'): Prisma.Sql {
  if (!scope || scope.kind === 'all') return Prisma.empty;
  return storeIdPredicateSql(alias, scope.storeId, false);
}

export function statsStoreWhere(
  scope: StatsStoreScope | undefined
): Prisma.InventoryTransactionWhereInput | undefined {
  if (!scope || scope.kind === 'all') return undefined;
  if (scope.isDefaultStore) {
    return { OR: [{ storeId: scope.storeId }, { storeId: { equals: null } }] };
  }
  return { storeId: scope.storeId };
}

export function statsCountSessionWhere(
  scope: StatsStoreScope | undefined
): Prisma.CountSessionWhereInput | undefined {
  if (!scope || scope.kind === 'all') return undefined;
  return { storeId: scope.storeId };
}

export function mergeInventoryTransactionWhere(
  base: Prisma.InventoryTransactionWhereInput,
  scope: StatsStoreScope | undefined
): Prisma.InventoryTransactionWhereInput {
  const extra = statsStoreWhere(scope);
  if (!extra) return base;
  return { AND: [base, extra] };
}

async function loadScopeContext(): Promise<{
  stores: StoreSummary[];
  defaultStoreId: string | null;
}> {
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
  const defaultStoreId = stores[0]?.id ?? (await getDefaultStoreId(prisma));
  return { stores, defaultStoreId };
}

async function resolveStatsStoreScopeForRequestImpl(): Promise<StatsStoreScope> {
  const { stores, defaultStoreId } = await loadScopeContext();
  let sessionUser: Awaited<ReturnType<typeof getSessionUser>> = null;
  try {
    sessionUser = await getSessionUser();
  } catch {
    sessionUser = null;
  }
  if (!sessionUser) {
    return resolveStatsStoreScope({
      role: 'STORE_MANAGER',
      staffStoreId: null,
      cookieStoreId: null,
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
  try {
    const jar = await cookies();
    cookieStoreId = readActiveStoreCookieValue(undefined, (name) => jar.get(name)?.value);
  } catch {
    cookieStoreId = null;
  }

  return resolveStatsStoreScope({
    role: sessionUser.role,
    staffStoreId,
    cookieStoreId,
    knownStores: stores,
    defaultStoreId,
    multiStoreFeatureEnabled: isMultiStoreFeatureEnabled(),
  });
}

const cachedStatsScope = cache(resolveStatsStoreScopeForRequestImpl);

export async function getStatsStoreScopeForRequest(): Promise<StatsStoreScope> {
  return cachedStatsScope();
}

export { ACTIVE_STORE_COOKIE };