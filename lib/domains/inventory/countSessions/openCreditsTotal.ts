import { prisma } from '@/lib/db/prisma';

/** Single source for OPEN supplier CREDIT rows (not voided). */
export async function loadOpenVendorCreditsSummary(): Promise<{ total: number; count: number }> {
  const agg = await prisma.supplierActivity.aggregate({
    where: { type: 'CREDIT', creditStatus: 'OPEN', voidedAt: null },
    _sum: { amount: true },
    _count: { _all: true },
  });
  return { total: Number((agg._sum.amount ?? 0).toFixed(2)), count: agg._count._all };
}