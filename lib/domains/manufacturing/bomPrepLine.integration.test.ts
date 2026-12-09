import assert from 'node:assert/strict';
import test from 'node:test';
import { InventoryLocation } from '@prisma/client';
import { prisma } from '@/lib/domains/inventory/ledger';
import { buildManufacturingRecipeCatalog } from '@/lib/domains/manufacturing/buildCatalog';
import { canRunDbIntegrationTests } from '@/lib/testing/databaseTestGuard';

const hasDb = canRunDbIntegrationTests();

test('BOM on-hand follows the department prep location', { skip: !hasDb }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }

  const stamp = `prep-line-${Date.now()}`;
  const produce = await prisma.product.create({
    data: {
      name: `Prep Produce ${stamp}`,
      department: 'PRODUCE',
      standardCost: 2,
      retailPrice: 4,
      unitType: 'UNIT',
    },
  });
  const grocery = await prisma.product.create({
    data: {
      name: `Prep Grocery ${stamp}`,
      department: 'GROCERY',
      standardCost: 3,
      retailPrice: 6,
      unitType: 'LBS',
    },
  });
  const output = await prisma.product.create({
    data: {
      name: `Prep Out ${stamp}`,
      department: 'DELI_KITCHEN',
      standardCost: 1,
      retailPrice: 10,
      unitType: 'UNIT',
      isManufactured: true,
    },
  });
  const recipe = await prisma.recipe.create({
    data: {
      name: `Prep Recipe ${stamp}`,
      outputProductId: output.id,
      yieldPortions: 10,
      targetRetailPrice: 10,
      laborHours: 0,
      packagingCostPerUnit: 0,
      instructions: '',
      bomLines: {
        create: [
          {
            ingredientProductId: produce.id,
            quantityRequired: 1,
            unit: 'UNIT',
            allowVariance: false,
          },
          {
            ingredientProductId: grocery.id,
            quantityRequired: 1,
            unit: 'LBS',
            allowVariance: false,
          },
        ],
      },
    },
  });
  const productIds = [produce.id, grocery.id, output.id];
  const balances: Array<{ productId: string; location: InventoryLocation; qty: number }> = [
    { productId: produce.id, location: InventoryLocation.Retail_Floor, qty: 88 },
    { productId: produce.id, location: InventoryLocation.Main_Storage, qty: 7 },
    { productId: grocery.id, location: InventoryLocation.Kitchen_Prep, qty: 9 },
    { productId: grocery.id, location: InventoryLocation.Main_Storage, qty: 4 },
    { productId: grocery.id, location: InventoryLocation.Retail_Floor, qty: 88 },
  ];
  t.after(async () => {
    await prisma.inventoryTransaction.deleteMany({ where: { productId: { in: productIds } } });
    await prisma.recipeBOM.deleteMany({ where: { recipeId: recipe.id } });
    await prisma.recipe.delete({ where: { id: recipe.id } });
    await prisma.product.deleteMany({ where: { id: { in: productIds } } });
  });
  for (const [index, balance] of balances.entries()) {
    await prisma.inventoryTransaction.create({
      data: {
        productId: balance.productId,
        staffId: `prep-staff-${stamp}`,
        qtyChange: balance.qty,
        transactionType: 'Receive',
        fromLocation: InventoryLocation.External_Vendor,
        toLocation: balance.location,
        unitCostAtTime: 2,
        referenceId: `PREP-${stamp}-${index}`,
      },
    });
  }

  const stored = await prisma.recipe.findUnique({
    where: { id: recipe.id },
    include: {
      outputProduct: true,
      bomLines: { include: { ingredientProduct: true } },
    },
  });
  assert.ok(stored);
  const catalog = await buildManufacturingRecipeCatalog({
    ingredientSnapshots: new Map<string, { prepStock: number; unitCost: number }>(),
    recipeSource: [stored],
  });
  const line = catalog[0]?.bom ?? [];
  const produceLine = line.find((row) => row.ingredientProductId === produce.id);
  const groceryLine = line.find((row) => row.ingredientProductId === grocery.id);
  assert.ok(produceLine);
  assert.equal(produceLine.prepLocationName, 'Kitchen Prep');
  assert.equal(produceLine.prepOnHand, 0);
  assert.equal(produceLine.standardQtyPerBatch, 1);
  assert.ok(groceryLine);
  assert.equal(groceryLine.prepLocationName, 'Kitchen Prep');
  assert.equal(groceryLine.prepOnHand, 9);
});
