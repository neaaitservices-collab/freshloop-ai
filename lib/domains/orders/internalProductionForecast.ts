import {
  Department,
  InventoryLocation,
  ProductionDepartmentTransferStatus,
  TransactionType,
} from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import { canonicalDepartmentCode } from '@/lib/domains/inventory/inventoryCatalog';
import { isLotExpired } from '@/lib/domains/inventory/datedProductRotation';
import type { EffectiveOrderingSettings } from '@/lib/domains/inventory/orderSuggestion';
import { FOOD_TRANSFER_DEPARTMENTS } from '@/lib/domains/inventory/productionDepartmentTransfers';
import type { StockLevel } from '@/lib/domains/inventory/stock';
import { apQtyFromEpQty } from '@/lib/domains/manufacturing/yieldMath';
import type { OperationalStoreScope } from '@/lib/domains/stores/operationalStoreScope';
import { operationalStoreWhere } from '@/lib/domains/stores/operationalStorePredicate';

const MS_PER_DAY = 86_400_000;

export type InternalProductionDepartmentRow = {
  department: Department;
  floorStockUnits: number;
  pendingSentUnits: number;
  deptNeedUnits: number;
  sendFromStockUnits: number;
  newProductionUnits: number;
};

export type InternalProductionProductForecast = {
  productId: string;
  productName: string;
  availableProductionStock: number;
  departments: InternalProductionDepartmentRow[];
  totalNewProductionUnits: number;
};

export type InternalProductionIngredientRow = {
  ingredientProductId: string;
  ingredientName: string;
  newProductionUnits: number;
  extraDemandUnits: number;
  usesProductionConsume: boolean;
  addOnUnits: number;
};

export type InternalProductionForecastResult = {
  products: InternalProductionProductForecast[];
  ingredients: InternalProductionIngredientRow[];
  extraProductionDemandByIngredient: Map<string, number>;
};

function windowStart(days: number): Date {
  return new Date(Date.now() - days * MS_PER_DAY);
}

function isFoodDepartment(dept: Department): boolean {
  return FOOD_TRANSFER_DEPARTMENTS.includes(dept);
}

export async function computeInternalProductionForecast(
  levels: StockLevel[],
  settings: EffectiveOrderingSettings,
  scope?: OperationalStoreScope
): Promise<InternalProductionForecastResult> {
  const manufactured = levels.filter((row) => row.isManufactured);
  const storeFilter = operationalStoreWhere(scope);
  const storeId = scope?.storeId;
  const productIds = manufactured.map((row) => row.productId);
  const extraProductionDemandByIngredient = new Map<string, number>();

  if (productIds.length === 0) {
    return { products: [], ingredients: [], extraProductionDemandByIngredient };
  }

  const coverageDays =
    settings.deliveryDays + settings.nextOrderDays + settings.safetyDays;
  const lookbackFrom = windowStart(settings.lookbackDays);
  const slowFrom = windowStart(settings.slowLookbackDays);

  const [recipes, floorLots, pendingTransfers, recentConfirmed, salesRows, recipeIngredients] =
    await Promise.all([
      prisma.recipe.findMany({
        where: { outputProductId: { in: productIds }, status: { not: 'COMPLETED' } },
        include: {
          bomLines: {
            include: {
              ingredientProduct: { select: { yieldPct: true } },
            },
          },
          outputProduct: { select: { id: true, name: true, department: true, parCases: true, casePackSize: true } },
        },
      }),
      prisma.inventoryLot.findMany({
        where: {
          productId: { in: productIds },
          location: InventoryLocation.Retail_Floor,
          qtyRemaining: { gt: 0 },
          ...(storeFilter ?? {}),
        },
        select: {
          productId: true,
          qtyRemaining: true,
          department: true,
          expirationDate: true,
          product: { select: { department: true } },
        },
      }),
      prisma.productionDepartmentTransfer.findMany({
        where: {
          productId: { in: productIds },
          status: ProductionDepartmentTransferStatus.PENDING,
          ...(storeId ? { storeId } : {}),
        },
        select: { productId: true, destinationDepartment: true, quantitySent: true },
      }),
      prisma.productionDepartmentTransfer.findMany({
        where: {
          productId: { in: productIds },
          status: ProductionDepartmentTransferStatus.CONFIRMED,
          confirmedAt: { gte: slowFrom },
          ...(storeId ? { storeId } : {}),
        },
        select: {
          productId: true,
          destinationDepartment: true,
          quantityReceived: true,
        },
      }),
      prisma.inventoryTransaction.findMany({
        where: {
          productId: { in: productIds },
          transactionType: { in: [TransactionType.Sale, TransactionType.POS_Sale] },
          timestamp: { gte: slowFrom },
          ...(storeFilter ?? {}),
        },
        select: { productId: true, qtyChange: true, timestamp: true },
      }),
      prisma.recipeBOM.findMany({
        select: { ingredientProductId: true },
        distinct: ['ingredientProductId'],
      }),
    ]);

  const productionConsumeIngredients = new Set(
    recipeIngredients.map((row) => row.ingredientProductId)
  );

  const productionLots = await prisma.inventoryLot.findMany({
    where: {
      productId: { in: productIds },
      location: InventoryLocation.Deli_Grab_N_Go,
      qtyRemaining: { gt: 0 },
      ...(storeFilter ?? {}),
    },
    select: { productId: true, qtyRemaining: true, expirationDate: true },
  });

  const now = new Date();
  const productionOnHand = new Map<string, number>();
  for (const lot of productionLots) {
    if (isLotExpired(lot, now)) continue;
    productionOnHand.set(
      lot.productId,
      Number(((productionOnHand.get(lot.productId) ?? 0) + lot.qtyRemaining).toFixed(4))
    );
  }

  const pendingByProductDept = new Map<string, number>();
  for (const row of pendingTransfers) {
    const key = `${row.productId}:${row.destinationDepartment}`;
    pendingByProductDept.set(
      key,
      Number(((pendingByProductDept.get(key) ?? 0) + row.quantitySent).toFixed(4))
    );
  }

  const pendingTotalByProduct = new Map<string, number>();
  for (const row of pendingTransfers) {
    pendingTotalByProduct.set(
      row.productId,
      Number(((pendingTotalByProduct.get(row.productId) ?? 0) + row.quantitySent).toFixed(4))
    );
  }

  const transferShare = new Map<string, number>();
  for (const row of recentConfirmed) {
    const qty = row.quantityReceived ?? 0;
    const key = `${row.productId}:${row.destinationDepartment}`;
    transferShare.set(key, Number(((transferShare.get(key) ?? 0) + qty).toFixed(4)));
  }

  const salesPrimary = new Map<string, number>();
  const salesSlow = new Map<string, number>();
  for (const sale of salesRows) {
    const units = Math.abs(sale.qtyChange);
    salesSlow.set(sale.productId, Number(((salesSlow.get(sale.productId) ?? 0) + units).toFixed(4)));
    if (sale.timestamp >= lookbackFrom) {
      salesPrimary.set(
        sale.productId,
        Number(((salesPrimary.get(sale.productId) ?? 0) + units).toFixed(4))
      );
    }
  }

  const floorDeptStock = new Map<string, number>();
  for (const lot of floorLots) {
    if (isLotExpired(lot, now)) continue;
    const dept = lot.department ?? lot.product.department;
    const key = `${lot.productId}:${dept}`;
    floorDeptStock.set(
      key,
      Number(((floorDeptStock.get(key) ?? 0) + lot.qtyRemaining).toFixed(4))
    );
  }

  const products: InternalProductionProductForecast[] = [];
  const ingredientDemand = new Map<string, { name: string; units: number; productUnits: number }>();

  for (const recipe of recipes) {
    const output = recipe.outputProduct;
    if (!output) continue;
    const productId = output.id;
    const primary = salesPrimary.get(productId) ?? 0;
    const slow = salesSlow.get(productId) ?? 0;
    const totalSales = slow;
    let demandPerDay = primary / settings.lookbackDays;
    if (demandPerDay < settings.slowThreshold) {
      demandPerDay = slow / settings.slowLookbackDays;
    }

    const candidateDepts = new Set<Department>();
    for (const dept of FOOD_TRANSFER_DEPARTMENTS) candidateDepts.add(dept);
    if (isFoodDepartment(output.department)) candidateDepts.add(output.department);
    for (const lot of floorLots.filter((l) => l.productId === productId)) {
      candidateDepts.add(lot.department ?? lot.product.department);
    }
    for (const row of pendingTransfers.filter((p) => p.productId === productId)) {
      candidateDepts.add(row.destinationDepartment);
    }

    const deptRows: InternalProductionDepartmentRow[] = [];
    const deptNeedList: Array<{ department: Department; need: number }> = [];

    for (const department of candidateDepts) {
      const floorKey = `${productId}:${department}`;
      const floorStockUnits = floorDeptStock.get(floorKey) ?? 0;
      const pendingSentUnits = pendingByProductDept.get(floorKey) ?? 0;
      let deptNeedUnits = 0;
      if (totalSales <= 0 && department === output.department) {
        const casePack = output.casePackSize && output.casePackSize > 0 ? output.casePackSize : 1;
        deptNeedUnits = Math.max(
          0,
          Math.ceil(output.parCases * casePack - floorStockUnits - pendingSentUnits)
        );
      } else {
        const shareNumerator = transferShare.get(floorKey) ?? 0;
        const shareDenominator = [...transferShare.entries()]
          .filter(([k]) => k.startsWith(`${productId}:`))
          .reduce((s, [, v]) => s + v, 0);
        const deptShare =
          shareDenominator > 0
            ? shareNumerator / shareDenominator
            : department === output.department
              ? 1
              : 0;
        const deptDemandPerDay = demandPerDay * deptShare;
        deptNeedUnits = Math.max(
          0,
          Math.ceil(
            deptDemandPerDay * coverageDays - floorStockUnits - pendingSentUnits
          )
        );
      }
      if (deptNeedUnits <= 0 && floorStockUnits <= 0 && pendingSentUnits <= 0) continue;
      deptNeedList.push({ department, need: deptNeedUnits });
    }

    deptNeedList.sort((a, b) => b.need - a.need);
    const prodOnHand = productionOnHand.get(productId) ?? 0;
    const pendingTotal = pendingTotalByProduct.get(productId) ?? 0;
    let remainingProduction = Math.max(0, prodOnHand - pendingTotal);

    for (const { department, need } of deptNeedList) {
      const floorKey = `${productId}:${department}`;
      const sendFromStockUnits = Math.min(need, remainingProduction);
      remainingProduction = Number((remainingProduction - sendFromStockUnits).toFixed(4));
      const newProductionUnits = Math.max(0, need - sendFromStockUnits);
      deptRows.push({
        department,
        floorStockUnits: floorDeptStock.get(floorKey) ?? 0,
        pendingSentUnits: pendingByProductDept.get(floorKey) ?? 0,
        deptNeedUnits: need,
        sendFromStockUnits,
        newProductionUnits,
      });
    }

    const totalNewProductionUnits = deptRows.reduce((s, row) => s + row.newProductionUnits, 0);
    products.push({
      productId,
      productName: output.name,
      availableProductionStock: Math.max(0, prodOnHand - pendingTotal),
      departments: deptRows,
      totalNewProductionUnits,
    });

    if (totalNewProductionUnits > 0 && recipe.bomLines.length > 0) {
      const yieldPortions = recipe.yieldPortions > 0 ? recipe.yieldPortions : 1;
      for (const line of recipe.bomLines) {
        const perOutput = line.quantityRequired / yieldPortions;
        const epNeeded = perOutput * totalNewProductionUnits;
        const yieldPct = line.yieldPctOverride ?? line.ingredientProduct?.yieldPct ?? 100;
        const apNeeded = apQtyFromEpQty(epNeeded, yieldPct);
        const prior = ingredientDemand.get(line.ingredientProductId);
        ingredientDemand.set(line.ingredientProductId, {
          name: prior?.name ?? line.ingredientProductId,
          units: Number(((prior?.units ?? 0) + apNeeded).toFixed(4)),
          productUnits: totalNewProductionUnits,
        });
      }
    }
  }

  const ingredientIds = [...ingredientDemand.keys()];
  const ingredientProducts =
    ingredientIds.length > 0
      ? await prisma.product.findMany({
          where: { id: { in: ingredientIds } },
          select: { id: true, name: true },
        })
      : [];
  const ingredientNameById = new Map(ingredientProducts.map((p) => [p.id, p.name]));

  const ingredients: InternalProductionIngredientRow[] = [];
  for (const [ingredientProductId, row] of ingredientDemand) {
    const usesProductionConsume = productionConsumeIngredients.has(ingredientProductId);
    const addOnUnits = usesProductionConsume ? 0 : row.units;
    if (addOnUnits > 0) {
      extraProductionDemandByIngredient.set(ingredientProductId, addOnUnits);
    }
    ingredients.push({
      ingredientProductId,
      ingredientName: ingredientNameById.get(ingredientProductId) ?? row.name,
      newProductionUnits: row.productUnits,
      extraDemandUnits: row.units,
      usesProductionConsume,
      addOnUnits,
    });
  }

  return { products, ingredients, extraProductionDemandByIngredient };
}

export function departmentLabelForForecast(dept: Department): string {
  return canonicalDepartmentCode(dept).replace(/_/g, ' ');
}