import { Prisma } from '@prisma/client';
import type { OperationalStoreScope } from '@/lib/domains/stores/operationalStoreScope';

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

/** Half-open SQL fragment for aliased tables with store_id. No filter when single-store. */
export function operationalStoreSql(scope: OperationalStoreScope | undefined, alias: string): Prisma.Sql {
  if (!scope?.multiStore) return Prisma.empty;
  return storeIdPredicateSql(alias, scope.storeId, scope.isDefaultStore);
}

/** Predicate for JOIN ON (no leading AND). */
export function operationalStoreJoinOn(
  scope: OperationalStoreScope | undefined,
  alias: string
): Prisma.Sql {
  if (!scope?.multiStore) return Prisma.sql`TRUE`;
  return storeIdJoinPredicate(alias, scope.storeId, scope.isDefaultStore);
}

export function operationalStoreWhere(
  scope: OperationalStoreScope | undefined
): { OR: [{ storeId: string }, { storeId: { equals: null } }] } | { storeId: string } | undefined {
  if (!scope?.multiStore) return undefined;
  if (scope.isDefaultStore) {
    return { OR: [{ storeId: scope.storeId }, { storeId: { equals: null } }] };
  }
  return { storeId: scope.storeId };
}

export function mergeOperationalStoreWhere<T extends { AND?: unknown }>(
  base: T,
  scope: OperationalStoreScope | undefined
): T {
  const extra = operationalStoreWhere(scope);
  if (!extra) return base;
  return { ...base, AND: [...(Array.isArray(base.AND) ? base.AND : base.AND ? [base.AND] : []), extra] };
}