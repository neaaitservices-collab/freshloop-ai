import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import {
  mergeSupplierRecordWhere,
  supplierRecordStatsWhere,
} from '@/lib/domains/stores/supplierRecordStoreScope';
import {
  getStatsStoreScopeForRequest,
  type StatsStoreScope,
} from '@/lib/domains/stores/statsStoreScope';

/** Single source for OPEN supplier CREDIT rows (not voided). */
export async function loadOpenVendorCreditsSummary(
  storeScope?: StatsStoreScope
): Promise<{ total: number; count: number }> {
  const scope = storeScope ?? (await getStatsStoreScopeForRequest());
  const agg = await prisma.supplierActivity.aggregate({
    where: mergeSupplierRecordWhere<Prisma.SupplierActivityWhereInput>(
      { type: 'CREDIT', creditStatus: 'OPEN', voidedAt: null },
      supplierRecordStatsWhere(scope)
    ),
    _sum: { amount: true },
    _count: { _all: true },
  });
  return { total: Number((agg._sum.amount ?? 0).toFixed(2)), count: agg._count._all };
}
