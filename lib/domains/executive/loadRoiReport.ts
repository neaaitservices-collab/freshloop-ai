import 'server-only';

import { TransactionType } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import { findLatestStoreSetting } from '@/lib/domains/stats/storeSettingSelect';
import { PLATFORM_DEFAULTS } from '@/lib/domains/stats/platformSettingsDefaults';
import { decodeStoreSettingName, resolveFreshLoopMonthlyCost } from '@/lib/domains/executive/freshLoopMoney';
import { buildRoiView, type RoiView } from '@/lib/domains/executive/roiView';
import { roiPeriodRange, type RoiPeriodPreset } from '@/lib/domains/executive/roiPeriod';
import type { RoiLot, RoiSaleRow, RoiWasteRow } from '@/lib/domains/executive/roiMath';

export async function loadRoiReport(preset: RoiPeriodPreset, now = new Date()): Promise<RoiView> {
  const window = roiPeriodRange(preset, now);
  const [setting, rows] = await Promise.all([
    findLatestStoreSetting(),
    prisma.inventoryTransaction.findMany({
      where: {
        timestamp: { gte: window.prior.startUtc, lt: window.current.endUtc },
        transactionType: {
          in: [TransactionType.Waste, TransactionType.Sale, TransactionType.POS_Sale],
        },
      },
      select: {
        timestamp: true,
        qtyChange: true,
        transactionType: true,
        fromLocation: true,
        referenceId: true,
        notes: true,
        realizedLineRevenue: true,
        productId: true,
        product: { select: { department: true } },
      },
    }),
  ]);

  const productIds = [...new Set(rows.map((row) => row.productId))];
  const lotRows =
    productIds.length === 0
      ? []
      : await prisma.inventoryLot.findMany({
          where: { productId: { in: productIds }, qtyRemaining: { gt: 0 } },
          select: {
            productId: true,
            location: true,
            unitCostAtTime: true,
            qtyRemaining: true,
            expirationDate: true,
            receivedAt: true,
          },
        });

  const waste: RoiWasteRow[] = [];
  const sales: RoiSaleRow[] = [];
  for (const row of rows) {
    const at = row.timestamp.toISOString();
    if (row.transactionType === TransactionType.Waste) {
      waste.push({
        at,
        qty: Math.abs(row.qtyChange),
        fromLocation: row.fromLocation,
        referenceId: row.referenceId,
        notes: row.notes,
        department: row.product.department,
        productId: row.productId,
      });
      continue;
    }
    sales.push({
      at,
      qtyChange: row.qtyChange,
      realizedLineRevenue: row.realizedLineRevenue,
      transactionType: row.transactionType,
      fromLocation: row.fromLocation,
      productId: row.productId,
    });
  }

  const lots: RoiLot[] = lotRows.map((lot) => ({
    productId: lot.productId,
    location: lot.location,
    unitCost: lot.unitCostAtTime,
    qtyRemaining: lot.qtyRemaining,
    expirationAt: lot.expirationDate ? lot.expirationDate.toISOString() : null,
    receivedAt: lot.receivedAt.toISOString(),
  }));

  const decoded = decodeStoreSettingName(setting?.storeName ?? '');
  const laborRate = setting?.defaultLaborRatePerHour ?? PLATFORM_DEFAULTS.defaultLaborRatePerHour;

  return buildRoiView({
    preset,
    current: window.current,
    prior: window.prior,
    waste,
    sales,
    lots,
    laborEntries: {},
    laborRate,
    monthlyCost: resolveFreshLoopMonthlyCost(decoded.monthlyCost),
    wasteGoalPct: setting?.targetWastePct ?? 2.5,
  });
}
