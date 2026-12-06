import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { Department, InventoryLocation, UnitType } from '@prisma/client';
import { getCurrentStock, prisma } from '@/lib/domains/inventory/ledger';
import { applyInventoryFilters, EMPTY_INVENTORY_FILTERS } from '@/lib/domains/inventory/inventoryCatalog';
import { getStockLevels, moveProductionToFloor } from '@/lib/domains/inventory/stock';
import { executeManufacturingBatch } from '@/lib/domains/manufacturing/executeBatch';
import {
  computeRecipeCatalogFields,
  findOrLinkRecipeOutputProduct,
  normalizeRecipeDepartment,
} from '@/lib/domains/manufacturing/recipeCatalogProduct';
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

test(
  'recipe links finished SKU in proper catalog department without duplicates, executes into Production bucket with FIFO cost, filters by department, and transfers Production -> Floor',
  { skip: !hasDb },
  async (t) => {
    if (!(await connectOrSkip(t))) return;

    const stamp = `rcp-prod-${Date.now()}`;
    const operationId = randomUUID();
    const createdProductIds: string[] = [];
    let recipeId: string | null = null;

    t.after(async () => {
      await prisma.manufacturingOperation.deleteMany({ where: { id: operationId } });
      if (recipeId) {
        await prisma.recipeBOM.deleteMany({ where: { recipeId } });
        await prisma.recipe.deleteMany({ where: { id: recipeId } });
      }
      if (createdProductIds.length > 0) {
        await prisma.inventoryLot.deleteMany({ where: { productId: { in: createdProductIds } } });
        await prisma.inventoryTransaction.deleteMany({
          where: { productId: { in: createdProductIds } },
        });
        await prisma.product.deleteMany({ where: { id: { in: createdProductIds } } });
      }
    });

    // 1. Seed a raw ingredient in Kitchen_Prep with two FIFO lots ($2.00 and $4.00)
    const apples = await prisma.product.create({
      data: {
        name: `Test Baking Apples ${stamp}`,
        department: Department.PRODUCE,
        standardCost: 3,
        retailPrice: 6,
        shelfLifeDays: 14,
        unitType: UnitType.LBS,
      },
    });
    createdProductIds.push(apples.id);

    await prisma.inventoryTransaction.create({
      data: {
        productId: apples.id,
        staffId: `staff-${stamp}`,
        qtyChange: 6,
        transactionType: 'Receive',
        fromLocation: InventoryLocation.External_Vendor,
        toLocation: InventoryLocation.Kitchen_Prep,
        unitCostAtTime: 3,
        referenceId: `SEED-${stamp}`,
      },
    });
    await prisma.inventoryLot.create({
      data: {
        productId: apples.id,
        location: InventoryLocation.Kitchen_Prep,
        qtyRemaining: 2,
        unitCostAtTime: 2,
        receivedAt: new Date(Date.now() - 86_400_000 * 2),
      },
    });
    await prisma.inventoryLot.create({
      data: {
        productId: apples.id,
        location: InventoryLocation.Kitchen_Prep,
        qtyRemaining: 4,
        unitCostAtTime: 4,
        receivedAt: new Date(Date.now() - 86_400_000),
      },
    });

    // 2. Link/create finished catalog Product in BAKERY (normalized from "Bakery"), then re-link without duplicates
    const dept = normalizeRecipeDepartment('Bakery');
    const pricing = computeRecipeCatalogFields({
      yieldPortions: 4,
      packSize: 8,
      splitFactor: 2,
      ingredientCost: 12,
      laborHours: 0,
      laborRatePerHour: 17.6,
      packagingCostPerUnit: 0,
      targetMarginPct: 40,
    });

    const firstLink = await prisma.$transaction((tx) =>
      findOrLinkRecipeOutputProduct(tx, {
        name: `Rustic Sourdough ${stamp}`,
        department: dept,
        unitType: UnitType.LOAF,
        receivePackSize: pricing.receivePackSize,
        splitFactor: pricing.splitFactor,
        casePackSize: pricing.casePackSize,
        unitCost: pricing.unitCost,
        retailPrice: pricing.retailPrice,
        targetMargin: pricing.targetMargin,
      })
    );
    createdProductIds.push(firstLink.id);
    assert.equal(firstLink.created, true);
    assert.equal(firstLink.department, Department.BAKERY);

    // Re-calling with slightly different casing/spacing reuses the same SKU and aligns department
    const relinked = await prisma.$transaction((tx) =>
      findOrLinkRecipeOutputProduct(tx, {
        name: `  rustic sourdough ${stamp} `,
        department: Department.PRODUCE,
        unitType: UnitType.LOAF,
        receivePackSize: pricing.receivePackSize,
        splitFactor: pricing.splitFactor,
        casePackSize: pricing.casePackSize,
        unitCost: pricing.unitCost,
        retailPrice: pricing.retailPrice,
        targetMargin: pricing.targetMargin,
      })
    );
    assert.equal(relinked.id, firstLink.id);
    assert.equal(relinked.created, false);
    assert.equal(relinked.department, Department.PRODUCE);

    // Align back to BAKERY for the batch test
    const bakeryLinked = await prisma.$transaction((tx) =>
      findOrLinkRecipeOutputProduct(tx, {
        outputProductId: firstLink.id,
        name: `Rustic Sourdough ${stamp}`,
        department: Department.BAKERY,
        unitType: UnitType.LOAF,
        receivePackSize: pricing.receivePackSize,
        splitFactor: pricing.splitFactor,
        casePackSize: pricing.casePackSize,
        unitCost: pricing.unitCost,
        retailPrice: pricing.retailPrice,
        targetMargin: pricing.targetMargin,
      })
    );
    assert.equal(bakeryLinked.id, firstLink.id);
    assert.equal(bakeryLinked.department, Department.BAKERY);

    const recipe = await prisma.recipe.create({
      data: {
        name: `Rustic Sourdough ${stamp}`,
        category: 'Bakery',
        outputProductId: bakeryLinked.id,
        yieldPortions: 4,
        targetRetailPrice: pricing.retailPrice,
        laborHours: 1,
        laborRate: 20,
        packagingCostPerUnit: 0.5,
        instructions: 'Mix and bake.',
        bomLines: {
          create: {
            ingredientProductId: apples.id,
            quantityRequired: 4,
            unit: 'LBS',
            allowVariance: true,
          },
        },
      },
    });
    recipeId = recipe.id;

    // 3. Execute batch: consumes 4 lbs FIFO from Kitchen_Prep (2 lb @ $2 + 2 lb @ $4 = $12 total -> $3.00/loaf)
    const outcome = await executeManufacturingBatch({
      operationId,
      staffId: `staff-${stamp}`,
      staffRole: 'DELI_CHEF',
      recipeId: recipe.id,
      batchOutput: 4,
      enforceStockCheck: true,
    });

    assert.equal(outcome.idempotent, false);
    assert.equal(outcome.result.output_department, Department.BAKERY);
    assert.equal(outcome.result.total_batch_cost, 12);
    assert.equal(outcome.result.unit_output_cost, 3);
    assert.equal(await getCurrentStock(apples.id, InventoryLocation.Kitchen_Prep), 2);
    assert.equal(await getCurrentStock(bakeryLinked.id, InventoryLocation.Deli_Grab_N_Go), 4);
    assert.equal(await getCurrentStock(bakeryLinked.id, InventoryLocation.Retail_Floor), 0);

    // 4. Verify catalog / inventory levels include the finished SKU under BAKERY with productionQty = 4
    const allLevels = await getStockLevels();
    const bakeryFiltered = applyInventoryFilters(allLevels, {
      ...EMPTY_INVENTORY_FILTERS,
      department: 'BAKERY',
    });
    const skuRow = bakeryFiltered.find((row) => row.productId === bakeryLinked.id);
    assert.ok(skuRow, 'Finished recipe SKU must appear when filtering by BAKERY department');
    assert.equal(skuRow.productionQty, 4);
    assert.equal(skuRow.onHand, 0);
    assert.equal(skuRow.isManufactured, true);
    assert.equal(skuRow.low, false);
    assert.equal(skuRow.orderCost, 0);
    // FIFO ingredient cost on the batch is $3/loaf; catalog standardCost includes labor + packaging.
    assert.equal(skuRow.unitCost, 8.5);
    assert.equal(outcome.result.unit_output_cost, 3);

    const outputProduct = await prisma.product.findUnique({
      where: { id: bakeryLinked.id },
      select: { standardCost: true },
    });
    assert.equal(outputProduct?.standardCost, 8.5);

    // 5. Transfer 3 loaves from Production -> Retail Floor
    const moved = await moveProductionToFloor(
      bakeryLinked.id,
      `staff-${stamp}`,
      3,
      `move-${stamp}`
    );
    assert.equal(moved.units, 3);
    assert.equal(moved.level.productionQty, 1);
    assert.equal(moved.level.onHand, 3);
    assert.equal(await getCurrentStock(bakeryLinked.id, InventoryLocation.Deli_Grab_N_Go), 1);
    assert.equal(await getCurrentStock(bakeryLinked.id, InventoryLocation.Retail_Floor), 3);
  }
);
