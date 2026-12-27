import { InventoryLocation, TransactionType } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import { isLotExpired, isSyntheticExpiration } from '@/lib/domains/inventory/datedProductRotation';
import type { OrderSuggestionProductInputs } from '@/lib/domains/inventory/orderSuggestion';
import { loadOpenPoIncomingByProduct } from '@/lib/domains/orders/openPoIncoming';
import type { OperationalStoreScope } from '@/lib/domains/stores/operationalStoreScope';
import { operationalStoreWhere } from '@/lib/domains/stores/operationalStorePredicate';

export type BuyListInputsBundle = {
  byProduct: Map<string, OrderSuggestionProductInputs>;
};

const MS_PER_DAY = 86_400_000;

function windowStart(days: number): Date {
  return new Date(Date.now() - days * MS_PER_DAY);
}

export async function loadRecipeIngredientIds(): Promise<Set<string>> {
  const rows = await prisma.recipeBOM.findMany({
    select: { ingredientProductId: true },
    distinct: ['ingredientProductId'],
  });
  return new Set(rows.map((row: { ingredientProductId: string }) => row.ingredientProductId));
}

async function loadExpiredStorageByProduct(
  scope?: OperationalStoreScope
): Promise<Map<string, { expired: number; total: number }>> {
  const storeFilter = operationalStoreWhere(scope);
  const lots = await prisma.inventoryLot.findMany({
    where: {
      location: InventoryLocation.Main_Storage,
      qtyRemaining: { gt: 0 },
      ...(storeFilter ?? {}),
    },
    select: {
      productId: true,
      qtyRemaining: true,
      expirationDate: true,
    },
  });
  const map = new Map<string, { expired: number; total: number }>();
  const now = new Date();
  for (const lot of lots) {
    const qty = Number(lot.qtyRemaining);
    const bucket = map.get(lot.productId) ?? { expired: 0, total: 0 };
    bucket.total += qty;
    if (
      lot.expirationDate != null &&
      !isSyntheticExpiration(lot.expirationDate) &&
      isLotExpired({ expirationDate: lot.expirationDate }, now)
    ) {
      bucket.expired += qty;
    }
    map.set(lot.productId, bucket);
  }
  return map;
}

async function loadDemandWindows(
  productIds: readonly string[],
  primaryDays: number,
  slowDays: number,
  scope?: OperationalStoreScope,
  recipeIngredients?: Set<string>
): Promise<
  Map<string, { primaryWindowUnits: number; slowWindowUnits: number; usesProductionConsume: boolean }>
> {
  const ids = [...new Set(productIds)];
  const map = new Map<
    string,
    { primaryWindowUnits: number; slowWindowUnits: number; usesProductionConsume: boolean }
  >();
  if (ids.length === 0) return map;

  const storeFilter = operationalStoreWhere(scope);
  const slowFrom = windowStart(slowDays);
  const primaryFrom = windowStart(primaryDays);
  const ingredients = recipeIngredients ?? new Set<string>();

  const transactions = await prisma.inventoryTransaction.findMany({
    where: {
      AND: [
        ...(storeFilter ? [storeFilter] : []),
        {
          productId: { in: ids },
          timestamp: { gte: slowFrom },
          transactionType: {
            in: [TransactionType.Sale, TransactionType.POS_Sale, TransactionType.Production_Consume],
          },
        },
      ],
    },
    select: {
      productId: true,
      qtyChange: true,
      transactionType: true,
      timestamp: true,
    },
  });

  for (const id of ids) {
    map.set(id, { primaryWindowUnits: 0, slowWindowUnits: 0, usesProductionConsume: false });
  }

  const consumeSlowByProduct = new Map<string, number>();
  const consumePrimaryByProduct = new Map<string, number>();
  const saleSlowByProduct = new Map<string, number>();
  const salePrimaryByProduct = new Map<string, number>();

  for (const row of transactions) {
    const abs = Math.abs(row.qtyChange);
    const isSlow = row.timestamp >= slowFrom;
    const isPrimary = row.timestamp >= primaryFrom;
    if (row.transactionType === TransactionType.Production_Consume) {
      if (isSlow) {
        consumeSlowByProduct.set(row.productId, (consumeSlowByProduct.get(row.productId) ?? 0) + abs);
      }
      if (isPrimary) {
        consumePrimaryByProduct.set(
          row.productId,
          (consumePrimaryByProduct.get(row.productId) ?? 0) + abs
        );
      }
      continue;
    }
    if (
      row.transactionType === TransactionType.Sale ||
      row.transactionType === TransactionType.POS_Sale
    ) {
      if (isSlow) {
        saleSlowByProduct.set(row.productId, (saleSlowByProduct.get(row.productId) ?? 0) + abs);
      }
      if (isPrimary) {
        salePrimaryByProduct.set(
          row.productId,
          (salePrimaryByProduct.get(row.productId) ?? 0) + abs
        );
      }
    }
  }

  for (const id of ids) {
    const usesProductionConsume =
      ingredients.has(id) && (consumeSlowByProduct.get(id) ?? 0) > 0;
    if (usesProductionConsume) {
      map.set(id, {
        primaryWindowUnits: consumePrimaryByProduct.get(id) ?? 0,
        slowWindowUnits: consumeSlowByProduct.get(id) ?? 0,
        usesProductionConsume: true,
      });
    } else {
      map.set(id, {
        primaryWindowUnits: salePrimaryByProduct.get(id) ?? 0,
        slowWindowUnits: saleSlowByProduct.get(id) ?? 0,
        usesProductionConsume: false,
      });
    }
  }

  return map;
}

export async function loadBuyListInputs(
  productIds: readonly string[],
  settings: { lookbackDays: number; slowLookbackDays: number },
  scope?: OperationalStoreScope
): Promise<BuyListInputsBundle> {
  const recipeIngredients = await loadRecipeIngredientIds();
  const [expiredStorage, demand, openPo] = await Promise.all([
    loadExpiredStorageByProduct(scope),
    loadDemandWindows(
      productIds,
      settings.lookbackDays,
      settings.slowLookbackDays,
      scope,
      recipeIngredients
    ),
    loadOpenPoIncomingByProduct(scope),
  ]);

  const byProduct = new Map<string, OrderSuggestionProductInputs>();
  for (const productId of productIds) {
    const storage = expiredStorage.get(productId) ?? { expired: 0, total: 0 };
    const demandRow = demand.get(productId) ?? {
      primaryWindowUnits: 0,
      slowWindowUnits: 0,
      usesProductionConsume: false,
    };
    const po = openPo.get(productId) ?? { incomingPoCases: 0, hasUnparsedOpenPo: false };
    byProduct.set(productId, {
      primaryWindowUnits: demandRow.primaryWindowUnits,
      slowWindowUnits: demandRow.slowWindowUnits,
      usesProductionConsume: demandRow.usesProductionConsume,
      expiredStorageQty: storage.expired,
      storageQty: storage.total,
      incomingPoCases: po.incomingPoCases,
      hasUnparsedOpenPo: po.hasUnparsedOpenPo,
    });
  }

  return { byProduct };
}