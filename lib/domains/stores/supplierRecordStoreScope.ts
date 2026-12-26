import { Prisma } from '@prisma/client';
import {
  operationalStoreSql,
  operationalStoreWhere,
} from '@/lib/domains/stores/operationalStorePredicate';
import {
  getOperationalStoreForRequest,
  type OperationalStoreScope,
} from '@/lib/domains/stores/operationalStoreScope';
import {
  operationalStoreOwnsRow,
  resolveOperationalWriteStoreContext,
} from '@/lib/domains/stores/operationalWriteStoreScope';
import type { StatsStoreScope } from '@/lib/domains/stores/statsStoreScope';
import { storeIdForWrite } from '@/lib/domains/stores/storeStamp';

export type SupplierRecordStoreWhere =
  | { storeId: string }
  | { OR: [{ storeId: string }, { storeId: { equals: null } }] };

/** Operational store for supplier and receiving records. */
export async function resolveSupplierRecordOperationalScope(): Promise<OperationalStoreScope> {
  return getOperationalStoreForRequest();
}

export function supplierRecordOperationalWhere(
  scope: OperationalStoreScope | undefined
): SupplierRecordStoreWhere | undefined {
  return operationalStoreWhere(scope);
}

export function supplierRecordOperationalSql(
  scope: OperationalStoreScope | undefined,
  alias: string
): Prisma.Sql {
  return operationalStoreSql(scope, alias);
}

export function supplierRecordStatsWhere(
  scope: StatsStoreScope | undefined
): SupplierRecordStoreWhere | undefined {
  if (!scope || scope.kind === 'all') return undefined;
  if (scope.isDefaultStore) {
    return { OR: [{ storeId: scope.storeId }, { storeId: { equals: null } }] };
  }
  return { storeId: scope.storeId };
}

export function mergeSupplierRecordWhere<T extends object>(
  base: T,
  extra: SupplierRecordStoreWhere | undefined
): T {
  if (!extra) return base;
  return { AND: [base, extra] } as T;
}

/** Active store stamped on operational supplier/receiving writes. */
export async function storeIdForSupplierRecordWrite(): Promise<string | undefined> {
  const ctx = await resolveOperationalWriteStoreContext();
  if (ctx.storeId) return ctx.storeId;
  return (await storeIdForWrite()) ?? undefined;
}

export function supplierRecordOwnsRow(
  rowStoreId: string | null,
  scope: OperationalStoreScope
): boolean {
  return operationalStoreOwnsRow(rowStoreId, scope);
}

export function supplierRecordStoreStamp(
  storeId: string | null | undefined
): { storeId: string } | Record<string, never> {
  const trimmed = storeId?.trim();
  return trimmed ? { storeId: trimmed } : {};
}
