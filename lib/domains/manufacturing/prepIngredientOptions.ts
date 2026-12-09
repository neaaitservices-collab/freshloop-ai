import { type InventoryLocation } from '@prisma/client';
import { excludeVolumetricScrapFromStock, prisma } from '@/lib/domains/inventory/ledger';
import type { BomIngredientOption } from '@/lib/domains/manufacturing/bomIngredientOptions';
import {
  departmentPrepAvailability,
  inventoryLocationForDepartment,
} from '@/lib/domains/manufacturing/departmentStockLocation';
import { normalizeRecipeDepartment } from '@/lib/domains/manufacturing/recipeDepartmentPricing';

export type PrepIngredientOptions = {
  storeId: string | null;
  location: InventoryLocation;
  locationName: string;
  options: BomIngredientOption[];
};

/** The store whose ledger this process serves. Null when the database has no store row yet. */
export async function resolveInventoryStoreId(): Promise<string | null> {
  const setting = await prisma.storeSetting.findFirst({
    orderBy: { updatedAt: 'desc' },
    select: { storeId: true },
  });
  if (setting?.storeId) return setting.storeId;
  const store = await prisma.store.findFirst({
    orderBy: { createdAt: 'asc' },
    select: { id: true },
  });
  return store?.id ?? null;
}

function positiveQty(value: number | null | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  const rounded = Number(value.toFixed(4));
  return rounded > 0 ? rounded : 0;
}

/**
 * Ingredients with positive on-hand or an open lot at the prep location
 * `inventoryLocationForDepartment` assigns to the recipe's output department.
 * Does not load the rest of the catalog. `includeProductIds` are added even at 0.
 * A `storeId` other than this database's store returns no rows.
 */
export async function loadPrepIngredientOptions(input: {
  department: string;
  includeProductIds?: readonly string[];
  storeId: string | null;
}): Promise<PrepIngredientOptions> {
  const department = normalizeRecipeDepartment(input.department);
  const location = inventoryLocationForDepartment(department);
  const locationName = departmentPrepAvailability(department, {}).locationName;
  const activeStoreId = await resolveInventoryStoreId();
  if (input.storeId !== activeStoreId) {
    return { storeId: input.storeId, location, locationName, options: [] };
  }

  const [inflows, outflows, lots] = await Promise.all([
    prisma.inventoryTransaction.groupBy({
      by: ['productId'],
      where: {
        AND: [
          excludeVolumetricScrapFromStock(),
          { toLocation: location, qtyChange: { gt: 0 } },
        ],
      },
      _sum: { qtyChange: true },
    }),
    prisma.inventoryTransaction.groupBy({
      by: ['productId'],
      where: {
        AND: [
          excludeVolumetricScrapFromStock(),
          { fromLocation: location, qtyChange: { lt: 0 } },
        ],
      },
      _sum: { qtyChange: true },
    }),
    prisma.inventoryLot.groupBy({
      by: ['productId'],
      where: { location, qtyRemaining: { gt: 0 } },
      _sum: { qtyRemaining: true },
    }),
  ]);

  const ledgerOnHand = new Map<string, number>();
  const addLedger = (productId: string, delta: number) => {
    ledgerOnHand.set(productId, Number(((ledgerOnHand.get(productId) ?? 0) + delta).toFixed(4)));
  };
  for (const row of inflows) addLedger(row.productId, row._sum.qtyChange ?? 0);
  for (const row of outflows) addLedger(row.productId, row._sum.qtyChange ?? 0);

  const openLots = new Map<string, number>();
  for (const row of lots) {
    const qty = positiveQty(row._sum.qtyRemaining);
    if (qty > 0) openLots.set(row.productId, qty);
  }

  const inPrepStock = new Set<string>();
  for (const [productId, qty] of ledgerOnHand) {
    if (positiveQty(qty) > 0) inPrepStock.add(productId);
  }
  for (const productId of openLots.keys()) inPrepStock.add(productId);

  const includeIds = [
    ...new Set(
      (input.includeProductIds ?? []).map((id) => id.trim()).filter((id) => id.length > 0),
    ),
  ];
  const loadIds = [...new Set([...inPrepStock, ...includeIds])];
  if (loadIds.length === 0) {
    return { storeId: activeStoreId, location, locationName, options: [] };
  }

  const products = await prisma.product.findMany({
    where: { id: { in: loadIds } },
    select: {
      id: true,
      name: true,
      department: true,
      unitType: true,
      standardCost: true,
      retailPrice: true,
      catalogActive: true,
    },
    orderBy: { name: 'asc' },
  });

  const options = products.map((product): BomIngredientOption => {
    const ledger = positiveQty(ledgerOnHand.get(product.id));
    const lotQty = openLots.get(product.id) ?? 0;
    const displayed = ledger > 0 ? ledger : lotQty;
    const prep = departmentPrepAvailability(department, { [location]: displayed });
    const stocked = inPrepStock.has(product.id) && prep.onHand > 0;
    return {
      id: product.id,
      name: product.name,
      department: product.department,
      unitType: product.unitType,
      standardCost: product.standardCost,
      retailPrice: product.retailPrice,
      prepOnHand: stocked ? prep.onHand : 0,
      prepLocationName: prep.locationName,
      inPrepStock: stocked,
      zeroPrep: !stocked,
      inactive: !product.catalogActive,
      filtered: !stocked,
    };
  });

  return { storeId: activeStoreId, location, locationName, options };
}
