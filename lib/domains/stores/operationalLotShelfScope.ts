import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import { resolveEffectiveShelfLifeSettings } from '@/lib/domains/inventory/effectiveShelfLifeSettings';
import { formatShelfLifeDisplay } from '@/lib/domains/inventory/shelfLifeRemaining';
import {
  stockDaysRemainingFromCatalogRow,
  type StockDaysRemainingRowInput,
  type StockLevel,
} from '@/lib/domains/inventory/stock';
import type { PullSensitivityDays } from '@/lib/domains/inventory/pullSensitivity';
import type { OperationalStoreScope } from '@/lib/domains/stores/operationalStoreScope';
import { operationalStoreSql } from '@/lib/domains/stores/operationalStorePredicate';

export type OperationalLotShelfDates = {
  productId: string;
  oldestOpenLotReceivedAt: Date | null;
  earliestOpenLotExpiration: Date | null;
  lastReceiptAt: Date | null;
  expirationDate: Date | null;
};

function departmentFromLevel(level: StockLevel) {
  if (
    level.departmentDefaultRotationMode == null &&
    level.departmentDefaultShelfLifeDays == null &&
    level.departmentDefaultPullDays == null
  ) {
    return null;
  }
  return {
    defaultRotationMode: level.departmentDefaultRotationMode ?? null,
    defaultShelfLifeDays: level.departmentDefaultShelfLifeDays ?? null,
    defaultPullDays: level.departmentDefaultPullDays ?? null,
  };
}

export function applyScopedLotShelfFields(
  level: StockLevel,
  dates: OperationalLotShelfDates | undefined,
  storePullDefault: PullSensitivityDays,
  now: Date = new Date()
): StockLevel {
  const oldestOpenLotReceivedAt = dates?.oldestOpenLotReceivedAt ?? null;
  const earliestOpenLotExpiration = dates?.earliestOpenLotExpiration ?? null;
  const lastReceiptAt = dates?.lastReceiptAt ?? null;
  const expirationDate = dates?.expirationDate ?? null;
  const onHand = level.onHand;

  const effective = resolveEffectiveShelfLifeSettings({
    product: {
      rotationMode: level.rotationMode,
      rotationModeSetAt: level.rotationModeSetAt,
      shelfLifeDays: level.shelfLifeDays,
      shelfLifeSetAt: level.shelfLifeSetAt,
      pullSensitivityDays: level.pullSensitivityDays,
    },
    department: departmentFromLevel(level),
    storePullDays: storePullDefault,
  });
  const pullDays = effective.pullDays;

  const shelfDisplay = formatShelfLifeDisplay({
    row: {
      rotationMode: level.rotationMode,
      shelfLifeDays: level.shelfLifeDays,
      shelfLifeSetAt: level.shelfLifeSetAt,
      oldestOpenLotReceivedAt,
      earliestOpenLotExpiration,
      onHand,
      hasOpenLots: Boolean(oldestOpenLotReceivedAt) && onHand > 0,
    },
    pullDays,
    effective,
    now,
  });

  const daysInput: StockDaysRemainingRowInput = {
    expirationDate,
    shelfLifeDays: level.shelfLifeDays,
    lastReceiptAt,
    oldestOpenLotReceivedAt,
    rotationMode: level.rotationMode,
  };
  const daysRemaining =
    shelfDisplay.daysLeft !== null && Number.isFinite(shelfDisplay.daysLeft)
      ? shelfDisplay.daysLeft
      : stockDaysRemainingFromCatalogRow(daysInput, now);

  return {
    ...level,
    daysRemaining,
    shelfLifeLabel: shelfDisplay.text,
    shelfLifeMuted: shelfDisplay.muted,
    shelfInPullWindow: shelfDisplay.inPullWindow,
    expirationDate,
    earliestOpenLotExpiration: earliestOpenLotExpiration
      ? earliestOpenLotExpiration.toISOString()
      : null,
    lastReceiptAt: lastReceiptAt ? lastReceiptAt.toISOString() : null,
  };
}

type LotShelfAggRow = {
  productId: string;
  oldestOpenLotReceivedAt: Date | null;
  earliestOpenLotExpiration: Date | null;
};

type LedgerShelfAggRow = {
  productId: string;
  lastReceiptAt: Date | null;
  expirationDate: Date | null;
};

function productIdFilter(alias: string, productIds: string[] | undefined): Prisma.Sql {
  if (!productIds || productIds.length === 0) return Prisma.empty;
  const col = Prisma.raw(`${alias}."product_id"`);
  return Prisma.sql`AND ${col} IN (${Prisma.join(productIds)})`;
}

function ledgerProductIdFilter(productIds: string[] | undefined): Prisma.Sql {
  if (!productIds || productIds.length === 0) return Prisma.empty;
  return Prisma.sql`AND t."Product_ID" IN (${Prisma.join(productIds)})`;
}

export async function loadOperationalLotShelfDates(
  scope: OperationalStoreScope,
  productIds?: string[]
): Promise<Map<string, OperationalLotShelfDates>> {
  if (!scope.multiStore) return new Map();

  const lotStore = operationalStoreSql(scope, 'l');
  const txStore = operationalStoreSql(scope, 't');

  const [lotRows, ledgerRows] = await Promise.all([
    prisma.$queryRaw<LotShelfAggRow[]>`
      SELECT
        l.product_id AS "productId",
        MIN(l.received_at) AS "oldestOpenLotReceivedAt",
        MIN(l.expiration_date) FILTER (WHERE l.expiration_date IS NOT NULL) AS "earliestOpenLotExpiration"
      FROM inventory_lots l
      WHERE l.qty_remaining > 0
        ${lotStore}
        ${productIdFilter('l', productIds)}
      GROUP BY l.product_id
    `,
    prisma.$queryRaw<LedgerShelfAggRow[]>`
      SELECT
        t."Product_ID" AS "productId",
        MAX(t."timestamp") FILTER (WHERE t."Transaction_Type" = 'Receive'::"TransactionType") AS "lastReceiptAt",
        (ARRAY_AGG(t."expirationDate" ORDER BY t."timestamp" DESC)
          FILTER (WHERE t."expirationDate" IS NOT NULL))[1] AS "expirationDate"
      FROM "Inventory_Transactions" t
      WHERE TRUE
        ${txStore}
        ${ledgerProductIdFilter(productIds)}
      GROUP BY t."Product_ID"
    `,
  ]);

  const out = new Map<string, OperationalLotShelfDates>();
  for (const row of lotRows) {
    out.set(row.productId, {
      productId: row.productId,
      oldestOpenLotReceivedAt: row.oldestOpenLotReceivedAt,
      earliestOpenLotExpiration: row.earliestOpenLotExpiration,
      lastReceiptAt: null,
      expirationDate: null,
    });
  }
  for (const row of ledgerRows) {
    const existing = out.get(row.productId);
    if (existing) {
      existing.lastReceiptAt = row.lastReceiptAt;
      existing.expirationDate = row.expirationDate;
    } else {
      out.set(row.productId, {
        productId: row.productId,
        oldestOpenLotReceivedAt: null,
        earliestOpenLotExpiration: null,
        lastReceiptAt: row.lastReceiptAt,
        expirationDate: row.expirationDate,
      });
    }
  }
  return out;
}