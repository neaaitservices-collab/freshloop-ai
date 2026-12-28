import assert from 'node:assert/strict';
import test from 'node:test';
import { Department, InventoryLocation, TransactionType } from '@prisma/client';
import { prisma } from '@/lib/domains/inventory/ledger';
import { createLotOnReceive } from '@/lib/domains/inventory/lots';
import { computeInternalProductionForecast } from '@/lib/domains/orders/internalProductionForecast';
import type { StockLevel } from '@/lib/domains/inventory/stock';
import { canRunDbIntegrationTests } from '@/lib/testing/databaseTestGuard';

const hasDb = canRunDbIntegrationTests();

test('computeInternalProductionForecast returns empty without manufactured rows', async () => {
  const row: StockLevel = {
    productId: 'p1',
    name: 'Lettuce',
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
    onHand: 5,
    kitchenPrepQty: 0,
    parUnits: 0,
    onHandCases: 0,
    parCases: 0,
    orderCases: 0,
    orderCost: 0,
    low: false,
    receiveCaseCost: null,
    pullSensitivityDays: null,
    rotationMode: 'FRESHNESS_WINDOW',
    pullDays: 3,
    caseRetailPrice: null,
    retailPrice: null,
    regularRetailPrice: null,
    isMarkdown: false,
    daysRemaining: 5,
    shelfLifeLabel: '5d',
    shelfLifeMuted: false,
    shelfInPullWindow: false,
    shelfLifeDays: 5,
    isManufactured: false,
  };
  const result = await computeInternalProductionForecast(
    [row],
    {
      lookbackDays: 7,
      slowLookbackDays: 28,
      slowThreshold: 0.5,
      deliveryDays: 2,
      nextOrderDays: 1,
      safetyDays: 1,
      capPerishables: false,
    },
    undefined
  );
  assert.equal(result.products.length, 0);
});

test('forecast uses production stock before newProductionUnits', {
  skip: !hasDb,
}, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }
  const stamp = `ipf-${Date.now()}`;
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
  await prisma.$transaction(async (tx) => {
    await createLotOnReceive(tx, {
      productId: output.id,
      location: InventoryLocation.Deli_Grab_N_Go,
      qty: 20,
      unitCostAtTime: 2,
      receiveReferenceId: `${stamp}-prod`,
    });
    await tx.inventoryTransaction.create({
      data: {
        productId: output.id,
        staffId: `staff-${stamp}`,
        qtyChange: 20,
        transactionType: TransactionType.Production_Output,
        fromLocation: InventoryLocation.Kitchen_Prep,
        toLocation: InventoryLocation.Deli_Grab_N_Go,
        unitCostAtTime: 2,
        referenceId: `${stamp}-ledger`,
      },
    });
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
  await prisma.recipe.create({
    data: {
      name: `IPF recipe ${stamp}`,
      outputProductId: output.id,
      yieldPortions: 1,
      targetRetailPrice: 6,
      laborHours: 0,
      packagingCostPerUnit: 0,
      instructions: '',
      bomLines: {
        create: {
          ingredientProductId: ingredient.id,
          quantityRequired: 0.5,
          unit: 'UNIT',
          allowVariance: true,
        },
      },
    },
  });
  const level: StockLevel = {
    productId: output.id,
    name: output.name,
    barcode: null,
    supplier: 'S',
    department: 'DELI_KITCHEN',
    category: 'Deli',
    productType: 'grocery',
    origin: null,
    unitType: 'UNIT',
    casePackSize: 1,
    receivePackSize: 1,
    splitFactor: 1,
    unitCost: 2,
    onHand: 20,
    kitchenPrepQty: 0,
    parUnits: 0,
    onHandCases: 0,
    parCases: 0,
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
    productionQty: 20,
  };
  const forecast = await computeInternalProductionForecast(
    [level],
    {
      lookbackDays: 7,
      slowLookbackDays: 28,
      slowThreshold: 0.5,
      deliveryDays: 2,
      nextOrderDays: 1,
      safetyDays: 1,
      capPerishables: false,
    },
    undefined
  );
  const row = forecast.products.find((p) => p.productId === output.id);
  assert.ok(row);
  assert.equal(row.totalNewProductionUnits, 0);
});