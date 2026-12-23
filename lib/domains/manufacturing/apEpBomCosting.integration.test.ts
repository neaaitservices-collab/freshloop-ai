import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { InventoryLocation } from '@prisma/client';
import { getCurrentStock, prisma } from '@/lib/domains/inventory/ledger';
import { updateCase } from '@/lib/domains/inventory/stock';
import { executeManufacturingBatch } from '@/lib/domains/manufacturing/executeBatch';
import { canRunDbIntegrationTests } from '@/lib/testing/databaseTestGuard';

const hasDb = canRunDbIntegrationTests();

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

async function seedYieldBatch(input: {
  stamp: string;
  yieldPct: number | null;
  yieldPctOverride?: number | null;
  quantityRequired: number;
  onHand: number;
  unitCost: number;
}) {
  const ingredient = await prisma.product.create({
    data: {
      name: `APEP Ing ${input.stamp}`,
      department: 'PRODUCE',
      standardCost: input.unitCost,
      retailPrice: 4,
      shelfLifeDays: 5,
      unitType: 'LBS',
      yieldPct: input.yieldPct,
      catalogActive: false,
      casePackSize: 1,
      receivePackSize: 1,
      splitFactor: 1,
    },
  });
  const output = await prisma.product.create({
    data: {
      name: `APEP Out ${input.stamp}`,
      department: 'DELI_KITCHEN',
      standardCost: 1,
      retailPrice: 10,
      shelfLifeDays: 3,
      unitType: 'UNIT',
      isManufactured: true,
      catalogActive: false,
    },
  });
  const recipe = await prisma.recipe.create({
    data: {
      name: `APEP Recipe ${input.stamp}`,
      outputProductId: output.id,
      yieldPortions: 1,
      targetRetailPrice: 10,
      laborHours: 0,
      packagingCostPerUnit: 0,
      instructions: '',
      bomLines: {
        create: {
          ingredientProductId: ingredient.id,
          quantityRequired: input.quantityRequired,
          unit: 'LBS',
          allowVariance: true,
          yieldPctOverride: input.yieldPctOverride ?? null,
        },
      },
    },
  });
  await prisma.inventoryTransaction.create({
    data: {
      productId: ingredient.id,
      staffId: `apep-staff-${input.stamp}`,
      qtyChange: input.onHand,
      transactionType: 'Receive',
      fromLocation: InventoryLocation.External_Vendor,
      toLocation: InventoryLocation.Kitchen_Prep,
      unitCostAtTime: input.unitCost,
      referenceId: `SEED-${input.stamp}`,
    },
  });
  await prisma.inventoryLot.create({
    data: {
      productId: ingredient.id,
      location: InventoryLocation.Kitchen_Prep,
      qtyRemaining: input.onHand,
      unitCostAtTime: input.unitCost,
    },
  });
  return { ingredient, output, recipe };
}

async function removeYieldBatch(
  seeded: Awaited<ReturnType<typeof seedYieldBatch>>,
  operationIds: string[]
) {
  const productIds = [seeded.ingredient.id, seeded.output.id];
  await prisma.manufacturingOperation.deleteMany({ where: { id: { in: operationIds } } });
  await prisma.countLine.deleteMany({ where: { productId: { in: productIds } } }).catch(() => undefined);
  await prisma.inventoryLot.deleteMany({ where: { productId: { in: productIds } } });
  await prisma.inventoryTransaction.deleteMany({ where: { productId: { in: productIds } } });
  await prisma.recipeBOM.deleteMany({ where: { recipeId: seeded.recipe.id } });
  await prisma.recipe.delete({ where: { id: seeded.recipe.id } });
  await prisma.product.deleteMany({ where: { id: { in: productIds } } });
}

test('ap/ep bom costing: updateCase persists Product.yieldPct without changing standardCost or floor onHand', { skip: !hasDb }, async (t) => {
  if (!(await connectOrSkip(t))) return;
  const stamp = `apep-case-${Date.now()}`;
  const product = await prisma.product.create({
    data: {
      name: `APEP Catalog ${stamp}`,
      department: 'PRODUCE',
      standardCost: 1.4,
      retailPrice: 3,
      shelfLifeDays: 5,
      unitType: 'LBS',
      yieldPct: 100,
      catalogActive: false,
      casePackSize: 1,
      receivePackSize: 1,
      splitFactor: 1,
    },
  });
  t.after(async () => {
    await prisma.countLine.deleteMany({ where: { productId: product.id } }).catch(() => undefined);
    await prisma.inventoryLot.deleteMany({ where: { productId: product.id } });
    await prisma.inventoryTransaction.deleteMany({ where: { productId: product.id } });
    await prisma.product.deleteMany({ where: { id: product.id } });
  });
  await prisma.inventoryTransaction.create({
    data: {
      productId: product.id,
      staffId: `apep-staff-${stamp}`,
      qtyChange: 8,
      transactionType: 'Receive',
      fromLocation: InventoryLocation.External_Vendor,
      toLocation: InventoryLocation.Retail_Floor,
      unitCostAtTime: 1.4,
      referenceId: `SEED-FLOOR-${stamp}`,
    },
  });
  await prisma.inventoryLot.create({
    data: {
      productId: product.id,
      location: InventoryLocation.Retail_Floor,
      qtyRemaining: 8,
      unitCostAtTime: 1.4,
    },
  });

  const beforeOnHand = await getCurrentStock(product.id, InventoryLocation.Retail_Floor);
  const saved = await updateCase({
    productId: product.id,
    packSize: 1,
    splitFactor: 1,
    retailUnit: 'lb',
    yieldPct: 74,
  });
  const reloaded = await prisma.product.findUniqueOrThrow({ where: { id: product.id } });
  assert.equal(reloaded.yieldPct, 74);
  assert.equal(reloaded.standardCost, 1.4);
  assert.equal(saved.yieldPct, 74);
  assert.equal(saved.unitCost, 1.4);
  assert.equal(await getCurrentStock(product.id, InventoryLocation.Retail_Floor), beforeOnHand);
  assert.equal(saved.onHand, beforeOnHand);
});

test('ap/ep bom costing: executeBatch with yieldPct = 80 (10 lb EP recipe) deducts 12.5 lb AP', { skip: !hasDb }, async (t) => {
  if (!(await connectOrSkip(t))) return;
  const stamp = `apep-80-${Date.now()}`;
  const seeded = await seedYieldBatch({
    stamp,
    yieldPct: 80,
    quantityRequired: 10,
    onHand: 20,
    unitCost: 2,
  });
  const operationId = randomUUID();
  t.after(() => removeYieldBatch(seeded, [operationId]));

  const posted = await executeManufacturingBatch({
    operationId,
    staffId: 'apep-staff',
    staffRole: 'DELI_CHEF',
    recipeId: seeded.recipe.id,
    batchOutput: 1,
    enforceStockCheck: true,
  });
  const consume = await prisma.inventoryTransaction.findFirstOrThrow({
    where: {
      referenceId: posted.result.batch_reference_id,
      transactionType: 'Production_Consume',
    },
  });
  assert.equal(consume.qtyChange, -12.5);
  assert.equal(posted.result.ingredients_consumed[0]?.actual_qty_deducted, 12.5);
  assert.equal(posted.result.ingredients_consumed[0]?.ingredient_line_cost, 25);
  assert.equal(posted.result.unit_output_cost, 25);
  assert.equal(await getCurrentStock(seeded.ingredient.id, InventoryLocation.Kitchen_Prep), 7.5);
});

test('ap/ep bom costing: per-line RecipeBOM.yieldPctOverride drives AP deduction and cost; null override inherits Product.yieldPct', { skip: !hasDb }, async (t) => {
  if (!(await connectOrSkip(t))) return;
  const overrideStamp = `apep-ov-${Date.now()}`;
  const overrideSeed = await seedYieldBatch({
    stamp: overrideStamp,
    yieldPct: 100,
    yieldPctOverride: 74,
    quantityRequired: 10,
    onHand: 20,
    unitCost: 1.4,
  });
  const inheritStamp = `apep-inh-${Date.now()}`;
  const inheritSeed = await seedYieldBatch({
    stamp: inheritStamp,
    yieldPct: 80,
    yieldPctOverride: null,
    quantityRequired: 10,
    onHand: 20,
    unitCost: 2,
  });
  const overrideOp = randomUUID();
  const inheritOp = randomUUID();
  t.after(async () => {
    await removeYieldBatch(overrideSeed, [overrideOp]);
    await removeYieldBatch(inheritSeed, [inheritOp]);
  });

  const overridden = await executeManufacturingBatch({
    operationId: overrideOp,
    staffId: 'apep-staff',
    staffRole: 'DELI_CHEF',
    recipeId: overrideSeed.recipe.id,
    batchOutput: 1,
    enforceStockCheck: true,
  });
  assert.equal(overridden.result.ingredients_consumed[0]?.actual_qty_deducted, 13.513514);
  const overrideConsume = await prisma.inventoryTransaction.findFirstOrThrow({
    where: {
      referenceId: overridden.result.batch_reference_id,
      transactionType: 'Production_Consume',
    },
  });
  assert.equal(Number(Math.abs(overrideConsume.qtyChange).toFixed(4)), 13.5135);

  const inherited = await executeManufacturingBatch({
    operationId: inheritOp,
    staffId: 'apep-staff',
    staffRole: 'DELI_CHEF',
    recipeId: inheritSeed.recipe.id,
    batchOutput: 1,
    enforceStockCheck: true,
  });
  assert.equal(inherited.result.ingredients_consumed[0]?.actual_qty_deducted, 12.5);
});

test('ap/ep bom costing: explicit ingredient_overrides (actual_qty_used) is treated as raw AP weight', { skip: !hasDb }, async (t) => {
  if (!(await connectOrSkip(t))) return;
  const stamp = `apep-raw-${Date.now()}`;
  const seeded = await seedYieldBatch({
    stamp,
    yieldPct: 80,
    quantityRequired: 10,
    onHand: 20,
    unitCost: 2,
  });
  const operationId = randomUUID();
  t.after(() => removeYieldBatch(seeded, [operationId]));

  const posted = await executeManufacturingBatch({
    operationId,
    staffId: 'apep-staff',
    staffRole: 'DELI_CHEF',
    recipeId: seeded.recipe.id,
    batchOutput: 1,
    enforceStockCheck: true,
    ingredientOverrides: [
      { ingredient_product_id: seeded.ingredient.id, actual_qty_used: 10 },
    ],
  });
  const consume = await prisma.inventoryTransaction.findFirstOrThrow({
    where: {
      referenceId: posted.result.batch_reference_id,
      transactionType: 'Production_Consume',
    },
  });
  assert.equal(consume.qtyChange, -10);
  assert.equal(posted.result.ingredients_consumed[0]?.actual_qty_deducted, 10);
  assert.equal(posted.result.ingredients_consumed[0]?.ingredient_line_cost, 20);
});

test('ap/ep bom costing: yieldPct = 100 (and null) produces bit-for-bit identical deduction and batch cost to main', { skip: !hasDb }, async (t) => {
  if (!(await connectOrSkip(t))) return;
  for (const yieldPct of [100, null] as const) {
    const stamp = `apep-id-${String(yieldPct)}-${Date.now()}`;
    const seeded = await seedYieldBatch({
      stamp,
      yieldPct,
      quantityRequired: 2,
      onHand: 10,
      unitCost: 2,
    });
    const operationId = randomUUID();
    t.after(() => removeYieldBatch(seeded, [operationId]));
    const posted = await executeManufacturingBatch({
      operationId,
      staffId: 'apep-staff',
      staffRole: 'DELI_CHEF',
      recipeId: seeded.recipe.id,
      batchOutput: 1,
      enforceStockCheck: true,
    });
    const consume = await prisma.inventoryTransaction.findFirstOrThrow({
      where: {
        referenceId: posted.result.batch_reference_id,
        transactionType: 'Production_Consume',
      },
    });
    assert.equal(consume.qtyChange, -2);
    assert.equal(posted.result.ingredients_consumed[0]?.actual_qty_deducted, 2);
    assert.equal(posted.result.ingredients_consumed[0]?.ingredient_line_cost, 4);
    assert.equal(posted.result.unit_output_cost, 4);
    assert.equal(posted.result.total_batch_cost, 4);
  }
});
