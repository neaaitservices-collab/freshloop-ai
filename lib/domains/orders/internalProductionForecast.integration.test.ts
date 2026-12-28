import assert from 'node:assert/strict';
import test from 'node:test';
import { Department, InventoryLocation, TransactionType, UnitType } from '@prisma/client';
import { findCatalogUnitByAbbrev } from '@/lib/domains/catalog/unitCatalog';
import { getBuyListLevelsWithForecast } from '@/lib/domains/inventory/buyListLevels';
import { invalidateInventoryCaches } from '@/lib/domains/inventory/inventoryCache';
import { prisma } from '@/lib/domains/inventory/ledger';
import { createLotOnReceive } from '@/lib/domains/inventory/lots';
import {
  computeOrderSuggestion,
  type EffectiveOrderingSettings,
} from '@/lib/domains/inventory/orderSuggestion';
import type { StockLevel } from '@/lib/domains/inventory/stock';
import { sellableQtyFromBomQty } from '@/lib/domains/manufacturing/bomCaseConversion';
import { listCatalogUnits } from '@/lib/domains/catalog/unitCatalog';
import { computeInternalProductionForecast } from '@/lib/domains/orders/internalProductionForecast';
import { canRunDbIntegrationTests } from '@/lib/testing/databaseTestGuard';
import { sendProductionDepartmentTransfer } from '@/lib/domains/inventory/productionDepartmentTransfers';

const hasDb = canRunDbIntegrationTests();

const DEFAULT_SETTINGS: EffectiveOrderingSettings = {
  lookbackDays: 7,
  slowLookbackDays: 28,
  slowThreshold: 0.5,
  deliveryDays: 2,
  nextOrderDays: 1,
  safetyDays: 1,
  capPerishables: false,
};

function manufacturedLevel(row: {
  productId: string;
  name: string;
  department: string;
  onHand?: number;
  productionQty?: number;
  parCases?: number;
}): StockLevel {
  return {
    productId: row.productId,
    name: row.name,
    barcode: null,
    supplier: 'S',
    department: row.department,
    category: 'Deli',
    productType: 'grocery',
    origin: null,
    unitType: 'UNIT',
    casePackSize: 1,
    receivePackSize: 1,
    splitFactor: 1,
    unitCost: 2,
    onHand: row.onHand ?? 0,
    kitchenPrepQty: 0,
    parUnits: 0,
    onHandCases: 0,
    parCases: row.parCases ?? 0,
    orderCases: 0,
    orderCost: 0,
    low: false,
    receiveCaseCost: null,
    pullSensitivityDays: null,
    rotationMode: 'FRESHNESS_WINDOW',
    pullDays: 3,
    caseRetailPrice: null,
    retailPrice: 6,
    regularRetailPrice: 6,
    isMarkdown: false,
    daysRemaining: 5,
    shelfLifeLabel: '5d',
    shelfLifeMuted: false,
    shelfInPullWindow: false,
    shelfLifeDays: 5,
    isManufactured: true,
    productionQty: row.productionQty,
  };
}

async function seedProductionOutput(input: {
  stamp: string;
  qty: number;
  expirationDate?: Date | null;
}) {
  const output = await prisma.product.create({
    data: {
      name: `IPF out ${input.stamp}`,
      department: Department.DELI_KITCHEN,
      standardCost: 2,
      retailPrice: 6,
      casePackSize: 1,
      unitType: 'UNIT',
      isManufactured: true,
      parCases: 0,
    },
  });
  await prisma.$transaction(async (tx) => {
    await createLotOnReceive(tx, {
      productId: output.id,
      location: InventoryLocation.Deli_Grab_N_Go,
      qty: input.qty,
      unitCostAtTime: 2,
      expirationDate: input.expirationDate ?? null,
      receiveReferenceId: `${input.stamp}-prod`,
    });
    await tx.inventoryTransaction.create({
      data: {
        productId: output.id,
        staffId: `staff-${input.stamp}`,
        qtyChange: input.qty,
        transactionType: TransactionType.Production_Output,
        fromLocation: InventoryLocation.Kitchen_Prep,
        toLocation: InventoryLocation.Deli_Grab_N_Go,
        unitCostAtTime: 2,
        referenceId: `${input.stamp}-ledger`,
      },
    });
  });
  invalidateInventoryCaches();
  return output;
}

async function attachRecipe(outputId: string, stamp: string, ingredientId: string, bom: {
  quantityRequired: number;
  unit: UnitType;
}) {
  await prisma.recipe.create({
    data: {
      name: `IPF recipe ${stamp}`,
      outputProductId: outputId,
      yieldPortions: 1,
      targetRetailPrice: 6,
      laborHours: 0,
      packagingCostPerUnit: 0,
      instructions: '',
      bomLines: {
        create: {
          ingredientProductId: ingredientId,
          quantityRequired: bom.quantityRequired,
          unit: bom.unit,
          allowVariance: true,
        },
      },
    },
  });
}

async function seedFloorDeptLot(input: {
  productId: string;
  stamp: string;
  department: Department;
  qty: number;
  expirationDate?: Date | null;
}) {
  const ref = `${input.stamp}-${input.department}-floor`;
  await prisma.$transaction(async (tx) => {
    const lot = await createLotOnReceive(tx, {
      productId: input.productId,
      location: InventoryLocation.Retail_Floor,
      qty: input.qty,
      unitCostAtTime: 2,
      expirationDate: input.expirationDate ?? null,
      receiveReferenceId: ref,
      department: input.department,
    });
    await tx.inventoryTransaction.create({
      data: {
        productId: input.productId,
        staffId: `staff-${input.stamp}`,
        qtyChange: input.qty,
        transactionType: TransactionType.Receive,
        fromLocation: InventoryLocation.External_Vendor,
        toLocation: InventoryLocation.Retail_Floor,
        unitCostAtTime: 2,
        referenceId: ref,
      },
    });
    return lot;
  });
}

async function seedAttributedSale(input: {
  productId: string;
  stamp: string;
  qty: number;
  lotId: string;
  suffix: string;
}) {
  const sale = await prisma.inventoryTransaction.create({
    data: {
      productId: input.productId,
      staffId: `staff-${input.stamp}`,
      qtyChange: -input.qty,
      transactionType: TransactionType.Sale,
      fromLocation: InventoryLocation.Retail_Floor,
      toLocation: InventoryLocation.Customer_Out,
      unitCostAtTime: 2,
      realizedUnitPrice: 6,
      referenceId: `${input.stamp}-sale-${input.suffix}`,
      timestamp: new Date(),
    },
  });
  await prisma.inventoryLotConsumption.create({
    data: {
      transactionId: sale.id,
      lotId: input.lotId,
      productId: input.productId,
      qty: input.qty,
      unitCost: 2,
    },
  });
}

test('lot-consumption attribution splits deptNeedUnits by floor department', {
  skip: !hasDb,
}, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }
  const stamp = `ipf-b1-${Date.now()}`;
  const output = await prisma.product.create({
    data: {
      name: `IPF out ${stamp}`,
      department: Department.DELI_KITCHEN,
      standardCost: 2,
      retailPrice: 6,
      casePackSize: 1,
      unitType: 'UNIT',
      isManufactured: true,
      parCases: 0,
    },
  });
  const ingredient = await prisma.product.create({
    data: {
      name: `IPF ing ${stamp}`,
      department: Department.PRODUCE,
      standardCost: 1,
      retailPrice: 2,
      casePackSize: 1,
      unitType: 'UNIT',
    },
  });
  await attachRecipe(output.id, stamp, ingredient.id, { quantityRequired: 1, unit: 'UNIT' });
  let produceLotId = '';
  let dairyLotId = '';
  await prisma.$transaction(async (tx) => {
    const produceLot = await createLotOnReceive(tx, {
      productId: output.id,
      location: InventoryLocation.Retail_Floor,
      qty: 20,
      unitCostAtTime: 2,
      receiveReferenceId: `${stamp}-produce-lot`,
      department: Department.PRODUCE,
    });
    const dairyLot = await createLotOnReceive(tx, {
      productId: output.id,
      location: InventoryLocation.Retail_Floor,
      qty: 20,
      unitCostAtTime: 2,
      receiveReferenceId: `${stamp}-dairy-lot`,
      department: Department.DAIRY,
    });
    produceLotId = produceLot.id;
    dairyLotId = dairyLot.id;
  });
  await seedAttributedSale({
    productId: output.id,
    stamp,
    qty: 7,
    lotId: produceLotId,
    suffix: 'produce',
  });
  await seedAttributedSale({
    productId: output.id,
    stamp,
    qty: 7,
    lotId: dairyLotId,
    suffix: 'dairy',
  });
  await prisma.inventoryLot.update({ where: { id: produceLotId }, data: { qtyRemaining: 0 } });
  await prisma.inventoryLot.update({ where: { id: dairyLotId }, data: { qtyRemaining: 0 } });
  t.after(async () => {
    await prisma.inventoryLotConsumption.deleteMany({ where: { productId: output.id } });
    await prisma.inventoryTransaction.deleteMany({ where: { productId: output.id } });
    await prisma.inventoryLot.deleteMany({ where: { productId: output.id } });
    await prisma.recipe.deleteMany({ where: { outputProductId: output.id } });
    await prisma.product.deleteMany({ where: { id: { in: [output.id, ingredient.id] } } });
  });
  const forecast = await computeInternalProductionForecast(
    [manufacturedLevel({ productId: output.id, name: output.name, department: 'DELI_KITCHEN' })],
    DEFAULT_SETTINGS,
    undefined
  );
  const row = forecast.products.find((p) => p.productId === output.id);
  assert.ok(row);
  const produceDept = row.departments.find((d) => d.department === Department.PRODUCE);
  const dairyDept = row.departments.find((d) => d.department === Department.DAIRY);
  assert.ok(produceDept);
  assert.ok(dairyDept);
  assert.equal(produceDept.deptNeedUnits, 4);
  assert.equal(dairyDept.deptNeedUnits, 4);
});

test('pending transfer reduces deptNeedUnits and availableProductionStock', {
  skip: !hasDb,
}, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }
  const stamp = `ipf-b2-${Date.now()}`;
  const output = await seedProductionOutput({ stamp, qty: 10 });
  const ingredient = await prisma.product.create({
    data: {
      name: `IPF b2 ing ${stamp}`,
      department: Department.PRODUCE,
      standardCost: 1,
      retailPrice: 2,
      casePackSize: 1,
      unitType: 'UNIT',
    },
  });
  await attachRecipe(output.id, stamp, ingredient.id, { quantityRequired: 1, unit: 'UNIT' });
  t.after(async () => {
    await prisma.productionDepartmentTransfer.deleteMany({ where: { productId: output.id } });
    await prisma.inventoryTransaction.deleteMany({ where: { productId: output.id } });
    await prisma.inventoryLot.deleteMany({ where: { productId: output.id } });
    await prisma.recipe.deleteMany({ where: { outputProductId: output.id } });
    await prisma.product.deleteMany({ where: { id: { in: [output.id, ingredient.id] } } }).catch(() => undefined);
  });
  await prisma.$transaction(async (tx) => {
    const lot = await createLotOnReceive(tx, {
      productId: output.id,
      location: InventoryLocation.Retail_Floor,
      qty: 1,
      unitCostAtTime: 2,
      receiveReferenceId: `${stamp}-floor`,
      department: Department.PRODUCE,
    });
    const sale = await tx.inventoryTransaction.create({
      data: {
        productId: output.id,
        staffId: `staff-${stamp}`,
        qtyChange: -7,
        transactionType: TransactionType.Sale,
        fromLocation: InventoryLocation.Retail_Floor,
        toLocation: InventoryLocation.Customer_Out,
        unitCostAtTime: 2,
        timestamp: new Date(),
      },
    });
    await tx.inventoryLotConsumption.create({
      data: {
        transactionId: sale.id,
        lotId: lot.id,
        productId: output.id,
        qty: 7,
        unitCost: 2,
      },
    });
    await tx.inventoryLot.update({ where: { id: lot.id }, data: { qtyRemaining: 0 } });
  });
  const before = await computeInternalProductionForecast(
    [
      manufacturedLevel({
        productId: output.id,
        name: output.name,
        department: 'DELI_KITCHEN',
        productionQty: 10,
      }),
    ],
    DEFAULT_SETTINGS,
    undefined
  );
  const beforeRow = before.products[0];
  assert.ok(beforeRow);
  assert.equal(beforeRow.availableProductionStock, 10);
  const beforeProduce = beforeRow.departments.find((d) => d.department === Department.PRODUCE);
  assert.ok(beforeProduce);
  const needBefore = beforeProduce.deptNeedUnits;
  await sendProductionDepartmentTransfer({
    actor: { id: 'chef-1', role: 'DELI_CHEF', extraRoles: [] },
    productId: output.id,
    destinationDepartment: Department.PRODUCE,
    quantity: 3,
    clientMutationId: `${stamp}-pending`,
  });
  const after = await computeInternalProductionForecast(
    [
      manufacturedLevel({
        productId: output.id,
        name: output.name,
        department: 'DELI_KITCHEN',
        productionQty: 10,
      }),
    ],
    DEFAULT_SETTINGS,
    undefined
  );
  const afterRow = after.products[0];
  assert.ok(afterRow);
  assert.equal(afterRow.availableProductionStock, 7);
  const afterProduce = afterRow.departments.find((d) => d.department === Department.PRODUCE);
  assert.ok(afterProduce);
  assert.equal(afterProduce.pendingSentUnits, 3);
  assert.equal(afterProduce.deptNeedUnits, Math.max(0, needBefore - 3));
});

test('expired production and floor lots are excluded from forecast stock', {
  skip: !hasDb,
}, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }
  const stamp = `ipf-b3-${Date.now()}`;
  const expired = new Date('2018-01-01T00:00:00.000Z');
  const output = await seedProductionOutput({ stamp, qty: 5, expirationDate: expired });
  const ingredient = await prisma.product.create({
    data: {
      name: `IPF b3 ing ${stamp}`,
      department: Department.PRODUCE,
      standardCost: 1,
      retailPrice: 2,
      casePackSize: 1,
      unitType: 'UNIT',
    },
  });
  await attachRecipe(output.id, stamp, ingredient.id, { quantityRequired: 1, unit: 'UNIT' });
  await seedFloorDeptLot({
    productId: output.id,
    stamp,
    department: Department.PRODUCE,
    qty: 4,
    expirationDate: expired,
  });
  await seedFloorDeptLot({
    productId: output.id,
    stamp,
    department: Department.DAIRY,
    qty: 3,
    expirationDate: new Date('2032-01-01T00:00:00.000Z'),
  });
  t.after(async () => {
    await prisma.inventoryTransaction.deleteMany({ where: { productId: output.id } });
    await prisma.inventoryLot.deleteMany({ where: { productId: output.id } });
    await prisma.recipe.deleteMany({ where: { outputProductId: output.id } });
    await prisma.product.deleteMany({ where: { id: { in: [output.id, ingredient.id] } } }).catch(() => undefined);
  });
  const outputPar = await prisma.product.update({
    where: { id: output.id },
    data: { parCases: 10 },
  });
  const forecast = await computeInternalProductionForecast(
    [
      manufacturedLevel({
        productId: output.id,
        name: outputPar.name,
        department: 'DELI_KITCHEN',
        parCases: 10,
      }),
    ],
    DEFAULT_SETTINGS,
    undefined
  );
  const row = forecast.products[0];
  assert.ok(row);
  assert.equal(row.availableProductionStock, 0);
  const dairy = row.departments.find((d) => d.department === Department.DAIRY);
  assert.ok(dairy);
  assert.equal(dairy.floorStockUnits, 3);
  const produce = row.departments.find((d) => d.department === Department.PRODUCE);
  assert.ok(produce === undefined || produce.floorStockUnits === 0);
});

test('par fallback fills catalog department deptNeedUnits without sales', {
  skip: !hasDb,
}, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }
  const stamp = `ipf-b4-${Date.now()}`;
  const output = await prisma.product.create({
    data: {
      name: `IPF par ${stamp}`,
      department: Department.DELI_KITCHEN,
      standardCost: 2,
      retailPrice: 6,
      casePackSize: 4,
      unitType: 'UNIT',
      isManufactured: true,
      parCases: 3,
    },
  });
  const ingredient = await prisma.product.create({
    data: {
      name: `IPF par ing ${stamp}`,
      department: Department.PRODUCE,
      standardCost: 1,
      retailPrice: 2,
      casePackSize: 1,
      unitType: 'UNIT',
    },
  });
  await attachRecipe(output.id, stamp, ingredient.id, { quantityRequired: 1, unit: 'UNIT' });
  t.after(async () => {
    await prisma.recipe.deleteMany({ where: { outputProductId: output.id } });
    await prisma.product.deleteMany({ where: { id: { in: [output.id, ingredient.id] } } }).catch(() => undefined);
  });
  const forecast = await computeInternalProductionForecast(
    [
      manufacturedLevel({
        productId: output.id,
        name: output.name,
        department: 'DELI_KITCHEN',
        parCases: 3,
      }),
    ],
    DEFAULT_SETTINGS,
    undefined
  );
  const row = forecast.products[0];
  assert.ok(row);
  const catalogDept = row.departments.find((d) => d.department === Department.DELI_KITCHEN);
  assert.ok(catalogDept);
  assert.equal(catalogDept.deptNeedUnits, 12);
});

test('forecast splits sendFromStockUnits and newProductionUnits under demand', {
  skip: !hasDb,
}, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }
  const stamp = `ipf-b5-${Date.now()}`;
  const output = await seedProductionOutput({ stamp, qty: 5 });
  const ingredient = await prisma.product.create({
    data: {
      name: `IPF b5 ing ${stamp}`,
      department: Department.PRODUCE,
      standardCost: 1,
      retailPrice: 2,
      casePackSize: 1,
      unitType: 'UNIT',
    },
  });
  await attachRecipe(output.id, stamp, ingredient.id, { quantityRequired: 1, unit: 'UNIT' });
  const cleanupProductIds = [output.id, ingredient.id];
  t.after(async () => {
    await prisma.inventoryLotConsumption.deleteMany({ where: { productId: { in: cleanupProductIds } } });
    await prisma.inventoryTransaction.deleteMany({ where: { productId: { in: cleanupProductIds } } });
    await prisma.inventoryLot.deleteMany({ where: { productId: { in: cleanupProductIds } } });
    await prisma.recipe.deleteMany({ where: { outputProductId: { in: cleanupProductIds } } });
    await prisma.product.deleteMany({ where: { id: { in: cleanupProductIds } } }).catch(() => undefined);
  });
  await prisma.$transaction(async (tx) => {
    const lot = await createLotOnReceive(tx, {
      productId: output.id,
      location: InventoryLocation.Retail_Floor,
      qty: 10,
      unitCostAtTime: 2,
      receiveReferenceId: `${stamp}-floor`,
      department: Department.PRODUCE,
    });
    const sale = await tx.inventoryTransaction.create({
      data: {
        productId: output.id,
        staffId: `staff-${stamp}`,
        qtyChange: -14,
        transactionType: TransactionType.Sale,
        fromLocation: InventoryLocation.Retail_Floor,
        toLocation: InventoryLocation.Customer_Out,
        unitCostAtTime: 2,
        timestamp: new Date(),
      },
    });
    await tx.inventoryLotConsumption.create({
      data: {
        transactionId: sale.id,
        lotId: lot.id,
        productId: output.id,
        qty: 14,
        unitCost: 2,
      },
    });
    await tx.inventoryLot.update({ where: { id: lot.id }, data: { qtyRemaining: 0 } });
  });
  const partial = await computeInternalProductionForecast(
    [
      manufacturedLevel({
        productId: output.id,
        name: output.name,
        department: 'DELI_KITCHEN',
        productionQty: 5,
      }),
    ],
    DEFAULT_SETTINGS,
    undefined
  );
  const partialRow = partial.products[0];
  assert.ok(partialRow);
  const produce = partialRow.departments.find((d) => d.department === Department.PRODUCE);
  assert.ok(produce);
  assert.equal(produce.deptNeedUnits, 8);
  assert.equal(produce.sendFromStockUnits, 5);
  assert.equal(produce.newProductionUnits, 3);
  assert.equal(partialRow.totalNewProductionUnits, 3);
  const outputFull = await seedProductionOutput({ stamp: `${stamp}-full`, qty: 20 });
  cleanupProductIds.push(outputFull.id);
  await attachRecipe(outputFull.id, `${stamp}-full`, ingredient.id, { quantityRequired: 1, unit: 'UNIT' });
  await prisma.$transaction(async (tx) => {
    const lot = await createLotOnReceive(tx, {
      productId: outputFull.id,
      location: InventoryLocation.Retail_Floor,
      qty: 10,
      unitCostAtTime: 2,
      receiveReferenceId: `${stamp}-full-floor`,
      department: Department.PRODUCE,
    });
    const sale = await tx.inventoryTransaction.create({
      data: {
        productId: outputFull.id,
        staffId: `staff-${stamp}`,
        qtyChange: -7,
        transactionType: TransactionType.Sale,
        fromLocation: InventoryLocation.Retail_Floor,
        toLocation: InventoryLocation.Customer_Out,
        unitCostAtTime: 2,
        timestamp: new Date(),
      },
    });
    await tx.inventoryLotConsumption.create({
      data: {
        transactionId: sale.id,
        lotId: lot.id,
        productId: outputFull.id,
        qty: 7,
        unitCost: 2,
      },
    });
    await tx.inventoryLot.update({ where: { id: lot.id }, data: { qtyRemaining: 0 } });
  });
  const covered = await computeInternalProductionForecast(
    [
      manufacturedLevel({
        productId: outputFull.id,
        name: outputFull.name,
        department: 'DELI_KITCHEN',
        productionQty: 20,
      }),
    ],
    DEFAULT_SETTINGS,
    undefined
  );
  assert.equal(covered.products[0]?.totalNewProductionUnits, 0);
});

test('sellable-unit conversion applies to extraDemandUnits', {
  skip: !hasDb,
}, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }
  const stamp = `ipf-b6-${Date.now()}`;
  const lb = await findCatalogUnitByAbbrev('lb');
  assert.ok(lb);
  const output = await prisma.product.create({
    data: {
      name: `IPF conv out ${stamp}`,
      department: Department.DELI_KITCHEN,
      standardCost: 2,
      retailPrice: 6,
      casePackSize: 1,
      unitType: 'UNIT',
      isManufactured: true,
    },
  });
  const ingredient = await prisma.product.create({
    data: {
      name: `IPF conv ing ${stamp}`,
      department: Department.PRODUCE,
      standardCost: 1,
      retailPrice: 2,
      casePackSize: 1,
      unitType: 'LBS',
      packUnitId: lb.id,
      yieldUnitId: lb.id,
      yieldMultiplier: 2,
      receivePackSize: 1,
      splitFactor: 1,
    },
  });
  await attachRecipe(output.id, stamp, ingredient.id, { quantityRequired: 2, unit: 'LBS' });
  t.after(async () => {
    await prisma.inventoryLotConsumption.deleteMany({ where: { productId: output.id } });
    await prisma.inventoryTransaction.deleteMany({ where: { productId: output.id } });
    await prisma.inventoryLot.deleteMany({ where: { productId: output.id } });
    await prisma.recipe.deleteMany({ where: { outputProductId: output.id } });
    await prisma.product.deleteMany({ where: { id: { in: [output.id, ingredient.id] } } });
  });
  await prisma.$transaction(async (tx) => {
    const lot = await createLotOnReceive(tx, {
      productId: output.id,
      location: InventoryLocation.Retail_Floor,
      qty: 2,
      unitCostAtTime: 2,
      receiveReferenceId: `${stamp}-floor`,
      department: Department.PRODUCE,
    });
    const sale = await tx.inventoryTransaction.create({
      data: {
        productId: output.id,
        staffId: `staff-${stamp}`,
        qtyChange: -10,
        transactionType: TransactionType.Sale,
        fromLocation: InventoryLocation.Retail_Floor,
        toLocation: InventoryLocation.Customer_Out,
        unitCostAtTime: 2,
        timestamp: new Date(),
      },
    });
    await tx.inventoryLotConsumption.create({
      data: {
        transactionId: sale.id,
        lotId: lot.id,
        productId: output.id,
        qty: 10,
        unitCost: 2,
      },
    });
    await tx.inventoryLot.update({ where: { id: lot.id }, data: { qtyRemaining: 0 } });
  });
  const forecast = await computeInternalProductionForecast(
    [manufacturedLevel({ productId: output.id, name: output.name, department: 'DELI_KITCHEN' })],
    DEFAULT_SETTINGS,
    undefined
  );
  const ingRow = forecast.ingredients.find((r) => r.ingredientProductId === ingredient.id);
  assert.ok(ingRow);
  assert.ok(ingRow.newProductionUnits > 0);
  const units = await listCatalogUnits(false);
  const ingredientRecord = await prisma.product.findUniqueOrThrow({
    where: { id: ingredient.id },
    select: {
      receivePackSize: true,
      splitFactor: true,
      casePackSize: true,
      yieldMultiplier: true,
      packUnit: { select: { abbreviation: true } },
      yieldUnit: { select: { abbreviation: true } },
    },
  });
  const expected = sellableQtyFromBomQty({
    bomQty: 2 * ingRow.newProductionUnits,
    bomUnit: 'LBS',
    product: ingredientRecord,
    units,
  });
  assert.equal(ingRow.extraDemandUnits, expected);
  assert.notEqual(ingRow.extraDemandUnits, 2 * ingRow.newProductionUnits);
});

test('supplier add-ons respect Production_Consume and buy list enrichment', {
  skip: !hasDb,
}, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }
  const stamp = `ipf-b7-${Date.now()}`;
  const output = await prisma.product.create({
    data: {
      name: `IPF addon out ${stamp}`,
      department: Department.DELI_KITCHEN,
      standardCost: 2,
      retailPrice: 6,
      casePackSize: 1,
      unitType: 'UNIT',
      isManufactured: true,
    },
  });
  const addOnIngredient = await prisma.product.create({
    data: {
      name: `IPF addon free ${stamp}`,
      department: Department.PRODUCE,
      standardCost: 1,
      retailPrice: 2,
      casePackSize: 1,
      unitType: 'UNIT',
      parCases: 1,
    },
  });
  const consumeIngredient = await prisma.product.create({
    data: {
      name: `IPF addon consume ${stamp}`,
      department: Department.PRODUCE,
      standardCost: 1,
      retailPrice: 2,
      casePackSize: 1,
      unitType: 'UNIT',
      parCases: 1,
    },
  });
  await prisma.recipe.create({
    data: {
      name: `IPF addon recipe ${stamp}`,
      outputProductId: output.id,
      yieldPortions: 1,
      targetRetailPrice: 6,
      laborHours: 0,
      packagingCostPerUnit: 0,
      instructions: '',
      bomLines: {
        create: [
          {
            ingredientProductId: addOnIngredient.id,
            quantityRequired: 1,
            unit: 'UNIT',
            allowVariance: true,
          },
          {
            ingredientProductId: consumeIngredient.id,
            quantityRequired: 1,
            unit: 'UNIT',
            allowVariance: true,
          },
        ],
      },
    },
  });
  const extraOutputIds: string[] = [];
  t.after(async () => {
    const outputIds = [output.id, ...extraOutputIds];
    await prisma.inventoryLotConsumption.deleteMany({ where: { productId: { in: outputIds } } });
    await prisma.inventoryTransaction.deleteMany({
      where: { productId: { in: [...outputIds, addOnIngredient.id, consumeIngredient.id] } },
    });
    await prisma.inventoryLot.deleteMany({ where: { productId: { in: outputIds } } });
    await prisma.recipe.deleteMany({ where: { outputProductId: { in: outputIds } } });
    await prisma.product.deleteMany({
      where: { id: { in: [...outputIds, addOnIngredient.id, consumeIngredient.id] } },
    });
  });
  await prisma.$transaction(async (tx) => {
    const lot = await createLotOnReceive(tx, {
      productId: output.id,
      location: InventoryLocation.Retail_Floor,
      qty: 1,
      unitCostAtTime: 2,
      receiveReferenceId: `${stamp}-floor`,
      department: Department.PRODUCE,
    });
    const sale = await tx.inventoryTransaction.create({
      data: {
        productId: output.id,
        staffId: `staff-${stamp}`,
        qtyChange: -8,
        transactionType: TransactionType.Sale,
        fromLocation: InventoryLocation.Retail_Floor,
        toLocation: InventoryLocation.Customer_Out,
        unitCostAtTime: 2,
        timestamp: new Date(),
      },
    });
    await tx.inventoryLotConsumption.create({
      data: {
        transactionId: sale.id,
        lotId: lot.id,
        productId: output.id,
        qty: 8,
        unitCost: 2,
      },
    });
    await tx.inventoryLot.update({ where: { id: lot.id }, data: { qtyRemaining: 0 } });
    await tx.inventoryTransaction.create({
      data: {
        productId: consumeIngredient.id,
        staffId: `staff-${stamp}`,
        qtyChange: -2,
        transactionType: TransactionType.Production_Consume,
        fromLocation: InventoryLocation.Kitchen_Prep,
        toLocation: InventoryLocation.Kitchen_Prep,
        unitCostAtTime: 1,
        referenceId: `${stamp}-pc`,
        timestamp: new Date(),
      },
    });
  });
  invalidateInventoryCaches();
  const forecast = await computeInternalProductionForecast(
    [manufacturedLevel({ productId: output.id, name: output.name, department: 'DELI_KITCHEN' })],
    DEFAULT_SETTINGS,
    undefined
  );
  const freeRow = forecast.ingredients.find((r) => r.ingredientProductId === addOnIngredient.id);
  const consumeRow = forecast.ingredients.find((r) => r.ingredientProductId === consumeIngredient.id);
  assert.ok(freeRow);
  assert.ok(consumeRow);
  assert.equal(freeRow.usesProductionConsume, false);
  assert.equal(freeRow.addOnUnits, freeRow.extraDemandUnits);
  assert.ok(freeRow.addOnUnits > 0);
  assert.ok(forecast.extraProductionDemandByIngredient.get(addOnIngredient.id)! > 0);
  assert.equal(consumeRow.usesProductionConsume, true);
  assert.equal(consumeRow.addOnUnits, 0);
  const buyLevel: StockLevel = {
    productId: addOnIngredient.id,
    name: addOnIngredient.name,
    barcode: null,
    supplier: 'S',
    department: 'PRODUCE',
    category: 'Produce',
    productType: 'grocery',
    origin: null,
    unitType: 'UNIT',
    casePackSize: 1,
    receivePackSize: 1,
    splitFactor: 1,
    unitCost: 1,
    onHand: 0,
    kitchenPrepQty: 0,
    parUnits: 1,
    onHandCases: 0,
    parCases: 1,
    orderCases: 0,
    orderCost: 0,
    low: false,
    receiveCaseCost: null,
    pullSensitivityDays: null,
    rotationMode: 'FRESHNESS_WINDOW',
    pullDays: 3,
    caseRetailPrice: null,
    retailPrice: 2,
    regularRetailPrice: 2,
    isMarkdown: false,
    daysRemaining: 5,
    shelfLifeLabel: '5d',
    shelfLifeMuted: false,
    shelfInPullWindow: false,
    shelfLifeDays: 5,
    isManufactured: false,
  };
  const withoutAddOn = computeOrderSuggestion(buyLevel, DEFAULT_SETTINGS, {
    primaryWindowUnits: 0,
    slowWindowUnits: 0,
    usesProductionConsume: false,
    expiredStorageQty: 0,
    storageQty: 0,
    incomingPoCases: 0,
    hasUnparsedOpenPo: false,
  });
  const withAddOn = computeOrderSuggestion(buyLevel, DEFAULT_SETTINGS, {
    primaryWindowUnits: 0,
    slowWindowUnits: 0,
    usesProductionConsume: false,
    expiredStorageQty: 0,
    storageQty: 0,
    incomingPoCases: 0,
    hasUnparsedOpenPo: false,
    extraProductionDemandUnits: freeRow.addOnUnits,
  });
  assert.ok(withAddOn.suggestedCases > withoutAddOn.suggestedCases);
  assert.ok(withAddOn.orderCases > withoutAddOn.orderCases);
  const buyList = await getBuyListLevelsWithForecast(undefined, { bypassCache: true });
  const buyRow = buyList.find((r) => r.productId === addOnIngredient.id);
  assert.ok(buyRow);
  assert.ok((buyRow.suggestedCases ?? 0) > withoutAddOn.suggestedCases);

  const coveredOutput = await seedProductionOutput({ stamp: `${stamp}-covered`, qty: 20 });
  extraOutputIds.push(coveredOutput.id);
  await prisma.recipe.create({
    data: {
      name: `IPF addon covered recipe ${stamp}`,
      outputProductId: coveredOutput.id,
      yieldPortions: 1,
      targetRetailPrice: 6,
      laborHours: 0,
      packagingCostPerUnit: 0,
      instructions: '',
      bomLines: {
        create: [
          {
            ingredientProductId: addOnIngredient.id,
            quantityRequired: 1,
            unit: 'UNIT',
            allowVariance: true,
          },
          {
            ingredientProductId: consumeIngredient.id,
            quantityRequired: 1,
            unit: 'UNIT',
            allowVariance: true,
          },
        ],
      },
    },
  });
  await prisma.$transaction(async (tx) => {
    const lot = await createLotOnReceive(tx, {
      productId: coveredOutput.id,
      location: InventoryLocation.Retail_Floor,
      qty: 10,
      unitCostAtTime: 2,
      receiveReferenceId: `${stamp}-covered-floor`,
      department: Department.PRODUCE,
    });
    const sale = await tx.inventoryTransaction.create({
      data: {
        productId: coveredOutput.id,
        staffId: `staff-${stamp}`,
        qtyChange: -7,
        transactionType: TransactionType.Sale,
        fromLocation: InventoryLocation.Retail_Floor,
        toLocation: InventoryLocation.Customer_Out,
        unitCostAtTime: 2,
        timestamp: new Date(),
      },
    });
    await tx.inventoryLotConsumption.create({
      data: {
        transactionId: sale.id,
        lotId: lot.id,
        productId: coveredOutput.id,
        qty: 7,
        unitCost: 2,
      },
    });
    await tx.inventoryLot.update({ where: { id: lot.id }, data: { qtyRemaining: 0 } });
  });
  invalidateInventoryCaches();
  const covered = await computeInternalProductionForecast(
    [
      manufacturedLevel({
        productId: coveredOutput.id,
        name: coveredOutput.name,
        department: 'DELI_KITCHEN',
        productionQty: 20,
      }),
    ],
    DEFAULT_SETTINGS,
    undefined
  );
  assert.equal(covered.products[0]?.totalNewProductionUnits, 0);
  for (const id of [addOnIngredient.id, consumeIngredient.id] as const) {
    const ing = covered.ingredients.find((r) => r.ingredientProductId === id);
    assert.ok(ing === undefined || (ing.extraDemandUnits === 0 && ing.addOnUnits === 0));
    assert.equal(covered.extraProductionDemandByIngredient.get(id) ?? 0, 0);
  }
});

test('BOM conversion failure is flagged and excluded from supplier demand', {
  skip: !hasDb,
}, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }
  const stamp = `ipf-c-${Date.now()}`;
  const lb = await findCatalogUnitByAbbrev('lb');
  const each = await findCatalogUnitByAbbrev('each');
  assert.ok(lb && each);
  const output = await prisma.product.create({
    data: {
      name: `IPF fail out ${stamp}`,
      department: Department.DELI_KITCHEN,
      standardCost: 2,
      retailPrice: 6,
      casePackSize: 1,
      unitType: 'UNIT',
      isManufactured: true,
    },
  });
  const badIngredient = await prisma.product.create({
    data: {
      name: `IPF fail ing ${stamp}`,
      department: Department.PRODUCE,
      standardCost: 1,
      retailPrice: 2,
      casePackSize: 1,
      unitType: 'LBS',
      packUnitId: lb.id,
      yieldUnitId: each.id,
      receivePackSize: 1,
      splitFactor: 1,
    },
  });
  const goodIngredient = await prisma.product.create({
    data: {
      name: `IPF good ing ${stamp}`,
      department: Department.PRODUCE,
      standardCost: 1,
      retailPrice: 2,
      casePackSize: 1,
      unitType: 'UNIT',
      parCases: 1,
    },
  });
  await prisma.recipe.create({
    data: {
      name: `IPF fail recipe ${stamp}`,
      outputProductId: output.id,
      yieldPortions: 1,
      targetRetailPrice: 6,
      laborHours: 0,
      packagingCostPerUnit: 0,
      instructions: '',
      bomLines: {
        create: [
          {
            ingredientProductId: badIngredient.id,
            quantityRequired: 3,
            unit: 'LBS',
            allowVariance: true,
          },
          {
            ingredientProductId: goodIngredient.id,
            quantityRequired: 1,
            unit: 'UNIT',
            allowVariance: true,
          },
        ],
      },
    },
  });
  t.after(async () => {
    await prisma.inventoryLotConsumption.deleteMany({ where: { productId: output.id } });
    await prisma.inventoryTransaction.deleteMany({
      where: { productId: { in: [output.id, badIngredient.id, goodIngredient.id] } },
    });
    await prisma.inventoryLot.deleteMany({ where: { productId: output.id } });
    await prisma.recipe.deleteMany({ where: { outputProductId: output.id } });
    await prisma.product.deleteMany({
      where: { id: { in: [output.id, badIngredient.id, goodIngredient.id] } },
    });
  });
  await prisma.$transaction(async (tx) => {
    const lot = await createLotOnReceive(tx, {
      productId: output.id,
      location: InventoryLocation.Retail_Floor,
      qty: 1,
      unitCostAtTime: 2,
      receiveReferenceId: `${stamp}-floor`,
      department: Department.PRODUCE,
    });
    const sale = await tx.inventoryTransaction.create({
      data: {
        productId: output.id,
        staffId: `staff-${stamp}`,
        qtyChange: -6,
        transactionType: TransactionType.Sale,
        fromLocation: InventoryLocation.Retail_Floor,
        toLocation: InventoryLocation.Customer_Out,
        unitCostAtTime: 2,
        timestamp: new Date(),
      },
    });
    await tx.inventoryLotConsumption.create({
      data: {
        transactionId: sale.id,
        lotId: lot.id,
        productId: output.id,
        qty: 6,
        unitCost: 2,
      },
    });
    await tx.inventoryLot.update({ where: { id: lot.id }, data: { qtyRemaining: 0 } });
  });
  const forecast = await computeInternalProductionForecast(
    [manufacturedLevel({ productId: output.id, name: output.name, department: 'DELI_KITCHEN' })],
    DEFAULT_SETTINGS,
    undefined
  );
  const badRow = forecast.ingredients.find((r) => r.ingredientProductId === badIngredient.id);
  const goodRow = forecast.ingredients.find((r) => r.ingredientProductId === goodIngredient.id);
  assert.ok(badRow);
  assert.ok(goodRow);
  assert.equal(badRow.conversionFailed, true);
  assert.equal(badRow.extraDemandUnits, 0);
  assert.equal(badRow.addOnUnits, 0);
  assert.equal(forecast.extraProductionDemandByIngredient.has(badIngredient.id), false);
  assert.notEqual(goodRow.conversionFailed, true);
  const unconvertedWouldBe = 3 * badRow.newProductionUnits;
  assert.ok(unconvertedWouldBe > 0);
  const buyList = await getBuyListLevelsWithForecast(undefined, { bypassCache: true });
  const badBuy = buyList.find((r) => r.productId === badIngredient.id);
  if (badBuy) {
    const parOnly = computeOrderSuggestion(
      {
        ...badBuy,
        parCases: badBuy.parCases ?? 0,
      },
      DEFAULT_SETTINGS,
      {
        primaryWindowUnits: 0,
        slowWindowUnits: 0,
        usesProductionConsume: false,
        expiredStorageQty: 0,
        storageQty: 0,
        incomingPoCases: 0,
        hasUnparsedOpenPo: false,
      }
    );
    assert.ok((badBuy.suggestedCases ?? 0) <= parOnly.suggestedCases + 0.01);
  }
});