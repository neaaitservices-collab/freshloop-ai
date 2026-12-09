import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { InventoryLocation, TransactionType } from '@prisma/client';
import { prisma } from '@/lib/domains/inventory/ledger';
import { executeManufacturingBatch } from '@/lib/domains/manufacturing/executeBatch';
import {
  PACKAGING_PRODUCT_UNKNOWN_WARNING,
  computeScaledBatchCost,
} from '@/lib/domains/manufacturing/batchCost';
import { suggestRecipeRetailPrices } from '@/lib/domains/manufacturing/recipeDepartmentPricing';
import { formatCadDigits, roundCadUnitCost } from '@/lib/utils/money';
import { canRunDbIntegrationTests } from '@/lib/testing/databaseTestGuard';

const hasDb = canRunDbIntegrationTests();
const STAFF_RATE = 22;
const RECIPE_RATE = 17.6;
const INGREDIENT_TOTAL = 0.483;
const LABOR_HOURS = 0.5;
const PACKAGING_PER_UNIT = 1;
const BATCH_OUTPUT = 10;

async function connectOrSkip(t: { skip: (message?: string) => void }): Promise<boolean> {
  if (!hasDb) {
    t.skip('Database unreachable.');
    return false;
  }
  try {
    await prisma.$connect();
    return true;
  } catch {
    t.skip('Database unreachable.');
    return false;
  }
}

async function seedBatch(stamp: string, laborRate: number | null) {
  const user = await prisma.user.create({
    data: {
      name: `Batch poster ${stamp}`,
      email: `batch-poster-${stamp}@example.com`,
      position: 'Deli',
      role: 'DELI_CHEF',
      hourlyRate: STAFF_RATE,
    },
  });
  const ingredient = await prisma.product.create({
    data: {
      name: `Loaded Ing ${stamp}`,
      department: 'PRODUCE',
      standardCost: INGREDIENT_TOTAL,
      retailPrice: 2,
      shelfLifeDays: 5,
      unitType: 'UNIT',
      casePackSize: 1,
      receivePackSize: 1,
      splitFactor: 1,
    },
  });
  const output = await prisma.product.create({
    data: {
      name: `Loaded Out ${stamp}`,
      department: 'DELI_KITCHEN',
      standardCost: 1,
      retailPrice: 6,
      shelfLifeDays: 3,
      unitType: 'UNIT',
      casePackSize: 1,
      receivePackSize: 1,
      splitFactor: 1,
      isManufactured: true,
    },
  });
  const recipe = await prisma.recipe.create({
    data: {
      name: `Loaded Recipe ${stamp}`,
      outputProductId: output.id,
      yieldPortions: BATCH_OUTPUT,
      targetRetailPrice: 6,
      laborHours: LABOR_HOURS,
      laborRate,
      packagingCostPerUnit: PACKAGING_PER_UNIT,
      instructions: '',
      bomLines: {
        create: {
          ingredientProductId: ingredient.id,
          quantityRequired: 1,
          unit: 'UNIT',
          allowVariance: true,
        },
      },
    },
  });
  await prisma.inventoryTransaction.create({
    data: {
      productId: ingredient.id,
      staffId: user.id,
      qtyChange: 2,
      transactionType: 'Receive',
      fromLocation: InventoryLocation.External_Vendor,
      toLocation: InventoryLocation.Kitchen_Prep,
      unitCostAtTime: INGREDIENT_TOTAL,
      referenceId: `SEED-${stamp}`,
    },
  });
  await prisma.inventoryLot.create({
    data: {
      productId: ingredient.id,
      location: InventoryLocation.Kitchen_Prep,
      qtyRemaining: 2,
      unitCostAtTime: INGREDIENT_TOTAL,
    },
  });
  return { user, ingredient, output, recipe };
}

async function teardown(
  seeded: Awaited<ReturnType<typeof seedBatch>>,
  operationId: string,
  referenceId: string
) {
  const productIds = [seeded.ingredient.id, seeded.output.id];
  await prisma.manufacturingOperation.deleteMany({ where: { id: operationId } });
  await prisma.inventoryLot.deleteMany({ where: { productId: { in: productIds } } });
  await prisma.inventoryTransaction.deleteMany({
    where: {
      OR: [{ productId: { in: productIds } }, { referenceId }],
    },
  });
  await prisma.recipeBOM.deleteMany({ where: { recipeId: seeded.recipe.id } });
  await prisma.recipe.delete({ where: { id: seeded.recipe.id } });
  await prisma.product.deleteMany({ where: { id: { in: productIds } } });
  await prisma.user.delete({ where: { id: seeded.user.id } });
}

async function postLoadedBatch(laborRate: number | null) {
  const stamp = randomUUID();
  const seeded = await seedBatch(stamp, laborRate);
  const operationId = randomUUID();
  const outcome = await executeManufacturingBatch({
    operationId,
    staffId: seeded.user.id,
    staffRole: 'DELI_CHEF',
    recipeId: seeded.recipe.id,
    batchOutput: BATCH_OUTPUT,
    enforceStockCheck: true,
  });
  return { seeded, operationId, referenceId: outcome.result.batch_reference_id, outcome };
}

test('output txn and lot store the loaded unit cost at the recipe labor rate', {
  skip: !hasDb,
}, async (t) => {
  if (!(await connectOrSkip(t))) return;
  const posted = await postLoadedBatch(RECIPE_RATE);
  t.after(() => teardown(posted.seeded, posted.operationId, posted.referenceId));

  const expected = computeScaledBatchCost({
    ingredientCost: INGREDIENT_TOTAL,
    laborHours: LABOR_HOURS,
    laborRatePerHour: RECIPE_RATE,
    packagingCostPerUnit: PACKAGING_PER_UNIT,
    standardYield: BATCH_OUTPUT,
    actualBatchOutput: BATCH_OUTPUT,
  });
  assert.equal(expected.unitCost, 1.9283);
  assert.equal(expected.laborCost, 8.8);

  const rows = await prisma.inventoryTransaction.findMany({
    where: { referenceId: posted.referenceId },
  });
  const consume = rows.filter((row) => row.transactionType === TransactionType.Production_Consume);
  const output = rows.filter((row) => row.transactionType === TransactionType.Production_Output);
  assert.equal(rows.length, 2);
  assert.equal(consume.length, 1);
  assert.equal(output.length, 1);
  assert.equal(consume[0]?.qtyChange, -1);
  assert.equal(consume[0]?.unitCostAtTime, INGREDIENT_TOTAL);
  assert.equal(output[0]?.qtyChange, BATCH_OUTPUT);
  assert.equal(output[0]?.unitCostAtTime, 1.9283);
  assert.equal(posted.outcome.result.unit_output_cost, 1.9283);
  assert.equal(posted.outcome.result.total_batch_cost, 19.283);
  assert.equal(posted.outcome.result.packaging_cost_warning, PACKAGING_PRODUCT_UNKNOWN_WARNING);
  const outputNotes = output[0]?.notes ?? '';
  assert.equal(outputNotes.includes(formatCadDigits(1.9283, 4)), true);
  assert.equal(outputNotes.includes(formatCadDigits(INGREDIENT_TOTAL, 4)), true);
  assert.equal(outputNotes.includes(formatCadDigits(expected.laborCost, 4)), true);
  assert.equal(outputNotes.includes(formatCadDigits(expected.packagingCost, 4)), true);
  assert.equal(outputNotes.includes(PACKAGING_PRODUCT_UNKNOWN_WARNING), true);

  const lot = await prisma.inventoryLot.findFirst({
    where: { receiveTransactionId: output[0]?.id },
  });
  assert.equal(lot?.location, InventoryLocation.Deli_Grab_N_Go);
  assert.equal(lot?.qtyRemaining, BATCH_OUTPUT);
  assert.equal(lot?.unitCostAtTime, 1.9283);

  const finished = await prisma.product.findUnique({
    where: { id: posted.seeded.output.id },
    select: { standardCost: true },
  });
  assert.equal(finished?.standardCost, 1.9283);

  const consumeValue = roundCadUnitCost(
    Math.abs(consume[0]?.qtyChange ?? 0) * (consume[0]?.unitCostAtTime ?? 0)
  );
  const outputValue = roundCadUnitCost(
    (output[0]?.qtyChange ?? 0) * (output[0]?.unitCostAtTime ?? 0)
  );
  assert.equal(
    outputValue,
    roundCadUnitCost(consumeValue + expected.laborCost + expected.packagingCost)
  );
});

test('labor falls back to the staff rate only when the recipe has no rate', {
  skip: !hasDb,
}, async (t) => {
  if (!(await connectOrSkip(t))) return;
  const posted = await postLoadedBatch(null);
  t.after(() => teardown(posted.seeded, posted.operationId, posted.referenceId));

  const expected = computeScaledBatchCost({
    ingredientCost: INGREDIENT_TOTAL,
    laborHours: LABOR_HOURS,
    laborRatePerHour: STAFF_RATE,
    packagingCostPerUnit: PACKAGING_PER_UNIT,
    standardYield: BATCH_OUTPUT,
    actualBatchOutput: BATCH_OUTPUT,
  });
  assert.equal(expected.unitCost, 2.1483);

  const output = await prisma.inventoryTransaction.findFirst({
    where: {
      referenceId: posted.referenceId,
      transactionType: TransactionType.Production_Output,
    },
  });
  const lot = await prisma.inventoryLot.findFirst({
    where: { receiveTransactionId: output?.id },
  });
  assert.equal(output?.unitCostAtTime, 2.1483);
  assert.equal(lot?.unitCostAtTime, 2.1483);
  assert.notEqual(output?.unitCostAtTime, 1.9283);
});

test('a zero loaded unit cost leaves catalog standardCost in place', {
  skip: !hasDb,
}, async (t) => {
  if (!(await connectOrSkip(t))) return;
  const stamp = randomUUID();
  const user = await prisma.user.create({
    data: {
      name: `Zero cost ${stamp}`,
      email: `zero-cost-${stamp}@example.com`,
      position: 'Deli',
      role: 'DELI_CHEF',
      hourlyRate: STAFF_RATE,
    },
  });
  const ingredient = await prisma.product.create({
    data: {
      name: `Zero Ing ${stamp}`,
      department: 'PRODUCE',
      standardCost: 0,
      retailPrice: 1,
      shelfLifeDays: 5,
      unitType: 'UNIT',
      casePackSize: 1,
      receivePackSize: 1,
      splitFactor: 1,
    },
  });
  const outputProduct = await prisma.product.create({
    data: {
      name: `Zero Out ${stamp}`,
      department: 'DELI_KITCHEN',
      standardCost: 4.5,
      retailPrice: 9,
      shelfLifeDays: 3,
      unitType: 'UNIT',
      casePackSize: 1,
      receivePackSize: 1,
      splitFactor: 1,
      isManufactured: true,
    },
  });
  const recipe = await prisma.recipe.create({
    data: {
      name: `Zero Recipe ${stamp}`,
      outputProductId: outputProduct.id,
      yieldPortions: 1,
      targetRetailPrice: 9,
      laborHours: 0,
      packagingCostPerUnit: 0,
      instructions: '',
      bomLines: {
        create: {
          ingredientProductId: ingredient.id,
          quantityRequired: 1,
          unit: 'UNIT',
          allowVariance: true,
        },
      },
    },
  });
  const operationId = randomUUID();
  t.after(async () => {
    const productIds = [ingredient.id, outputProduct.id];
    await prisma.manufacturingOperation.deleteMany({ where: { id: operationId } });
    await prisma.inventoryLot.deleteMany({ where: { productId: { in: productIds } } });
    await prisma.inventoryTransaction.deleteMany({ where: { productId: { in: productIds } } });
    await prisma.recipeBOM.deleteMany({ where: { recipeId: recipe.id } });
    await prisma.recipe.delete({ where: { id: recipe.id } });
    await prisma.product.deleteMany({ where: { id: { in: productIds } } });
    await prisma.user.delete({ where: { id: user.id } });
  });
  await prisma.inventoryTransaction.create({
    data: {
      productId: ingredient.id,
      staffId: user.id,
      qtyChange: 2,
      transactionType: 'Receive',
      fromLocation: InventoryLocation.External_Vendor,
      toLocation: InventoryLocation.Kitchen_Prep,
      unitCostAtTime: 0,
      referenceId: `SEED-${stamp}`,
    },
  });
  await prisma.inventoryLot.create({
    data: {
      productId: ingredient.id,
      location: InventoryLocation.Kitchen_Prep,
      qtyRemaining: 2,
      unitCostAtTime: 0,
    },
  });

  const outcome = await executeManufacturingBatch({
    operationId,
    staffId: user.id,
    staffRole: 'DELI_CHEF',
    recipeId: recipe.id,
    batchOutput: 1,
    enforceStockCheck: true,
  });
  assert.equal(outcome.result.unit_output_cost, 0);
  assert.equal(outcome.result.packaging_cost_warning, null);

  const finished = await prisma.product.findUnique({
    where: { id: outputProduct.id },
    select: { standardCost: true },
  });
  assert.equal(finished?.standardCost, 4.5);
  const floors = suggestRecipeRetailPrices(finished?.standardCost ?? 0);
  assert.equal(floors.margin35, Number((4.5 / 0.65).toFixed(2)));
  assert.equal(floors.margin40, Number((4.5 / 0.6).toFixed(2)));
});
