import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { NextRequest } from 'next/server';
import { InventoryLocation, type UnitType } from '@prisma/client';
import { PATCH } from '@/app/api/recipes/[id]/route';
import { POST } from '@/app/api/recipes/route';
import type { AuthSessionUser } from '@/lib/auth/staffSnapshot';
import { prisma } from '@/lib/domains/inventory/ledger';
import {
  formatBomIngredientOptionLabel,
  mergeAndPreselectBomIngredients,
} from '@/lib/domains/manufacturing/bomIngredientOptions';
import {
  loadPrepIngredientOptions,
  resolveInventoryStoreId,
} from '@/lib/domains/manufacturing/prepIngredientOptions';
import { UNKNOWN_INGREDIENT_MESSAGE } from '@/lib/domains/manufacturing/recipeIngredientError';
import { canRunDbIntegrationTests } from '@/lib/testing/databaseTestGuard';

const hasDb = canRunDbIntegrationTests();

const BOM_COLUMNS = {
  id: true,
  recipeId: true,
  ingredientProductId: true,
  quantityRequired: true,
  unit: true,
  allowVariance: true,
  notes: true,
} as const;

function setKitchenStaffTestAuth(auth: (() => Promise<AuthSessionUser>) | null) {
  (globalThis as {
    __freshloopKitchenStaffTestAuth?: (() => Promise<AuthSessionUser>) | null;
  }).__freshloopKitchenStaffTestAuth = auth;
}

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

test('prep ingredient options are only products stocked at the department prep location', { skip: !hasDb }, async (t) => {
  if (!(await connectOrSkip(t))) return;

  const stamp = `prep-opt-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const butter = await prisma.product.create({
    data: {
      name: `BUTTER ISIGNY ${stamp}`,
      department: 'DAIRY',
      standardCost: 4,
      retailPrice: 8,
      unitType: 'UNIT',
    },
  });
  const floorOnly = await prisma.product.create({
    data: {
      name: `FLOOR ONLY ${stamp}`,
      department: 'PRODUCE',
      standardCost: 1,
      retailPrice: 2,
      unitType: 'UNIT',
    },
  });
  const storageOnly = await prisma.product.create({
    data: {
      name: `STORAGE ONLY ${stamp}`,
      department: 'GROCERY',
      standardCost: 3,
      retailPrice: 6,
      unitType: 'LBS',
    },
  });
  const lotsOnly = await prisma.product.create({
    data: {
      name: `LOTS ONLY ${stamp}`,
      department: 'PRODUCE',
      standardCost: 1,
      retailPrice: 2,
      unitType: 'UNIT',
    },
  });
  const lemons = await prisma.product.create({
    data: {
      name: `LEMONS 88 ${stamp}`,
      department: 'PRODUCE',
      standardCost: 2,
      retailPrice: 4,
      unitType: 'UNIT',
      catalogActive: false,
    },
  });
  const productIds = [butter.id, floorOnly.id, storageOnly.id, lotsOnly.id, lemons.id];

  t.after(async () => {
    await prisma.inventoryLot.deleteMany({ where: { productId: { in: productIds } } });
    await prisma.inventoryTransaction.deleteMany({ where: { productId: { in: productIds } } });
    await prisma.product.deleteMany({ where: { id: { in: productIds } } });
  });

  await prisma.inventoryTransaction.createMany({
    data: [
      {
        productId: butter.id,
        staffId: `staff-${stamp}`,
        qtyChange: 12,
        transactionType: 'Receive',
        fromLocation: InventoryLocation.External_Vendor,
        toLocation: InventoryLocation.Kitchen_Prep,
        unitCostAtTime: 4,
        referenceId: `PREP-${stamp}-butter`,
      },
      {
        productId: floorOnly.id,
        staffId: `staff-${stamp}`,
        qtyChange: 9,
        transactionType: 'Receive',
        fromLocation: InventoryLocation.External_Vendor,
        toLocation: InventoryLocation.Retail_Floor,
        unitCostAtTime: 1,
        referenceId: `PREP-${stamp}-floor`,
      },
      {
        productId: storageOnly.id,
        staffId: `staff-${stamp}`,
        qtyChange: 4,
        transactionType: 'Receive',
        fromLocation: InventoryLocation.External_Vendor,
        toLocation: InventoryLocation.Main_Storage,
        unitCostAtTime: 3,
        referenceId: `PREP-${stamp}-storage`,
      },
    ],
  });
  await prisma.inventoryLot.create({
    data: {
      productId: butter.id,
      location: InventoryLocation.Kitchen_Prep,
      qtyRemaining: 1,
      unitCostAtTime: 4,
    },
  });
  await prisma.inventoryLot.create({
    data: {
      productId: lotsOnly.id,
      location: InventoryLocation.Kitchen_Prep,
      qtyRemaining: 3,
      unitCostAtTime: 1,
    },
  });

  const storeId = await resolveInventoryStoreId();
  const kitchen = await loadPrepIngredientOptions({
    department: 'DELI_KITCHEN',
    includeProductIds: [lemons.id],
    storeId,
  });
  const byId = new Map(kitchen.options.map((row) => [row.id, row]));
  const butterOption = byId.get(butter.id);
  const lotsOption = byId.get(lotsOnly.id);
  const lemonOption = byId.get(lemons.id);

  assert.equal(kitchen.location, InventoryLocation.Kitchen_Prep);
  assert.equal(kitchen.locationName, 'Kitchen Prep');
  assert.ok(butterOption);
  assert.equal(butterOption.inPrepStock, true);
  assert.equal(butterOption.prepOnHand, 12);
  assert.equal(butterOption.zeroPrep, false);
  assert.equal(
    formatBomIngredientOptionLabel(butterOption),
    `${butter.name} · 12 in Kitchen Prep`,
  );
  assert.ok(lotsOption);
  assert.equal(lotsOption.prepOnHand, 3);
  assert.equal(lotsOption.inPrepStock, true);
  assert.equal(byId.has(floorOnly.id), false);
  assert.equal(byId.has(storageOnly.id), false);
  assert.ok(lemonOption);
  assert.equal(lemonOption.inPrepStock, false);
  assert.equal(lemonOption.zeroPrep, true);
  assert.equal(lemonOption.prepOnHand, 0);
  assert.equal(lemonOption.inactive, true);
  assert.equal(lemonOption.filtered, true);
  assert.equal(
    formatBomIngredientOptionLabel(lemonOption),
    `${lemonOption.name} · 0 in prep · inactive, filtered`,
  );
  for (const row of kitchen.options) {
    if (row.id === lemons.id) continue;
    assert.equal(row.inPrepStock, true, row.id);
    assert.equal(row.prepOnHand > 0, true, row.id);
  }

  const grocery = await loadPrepIngredientOptions({
    department: 'GROCERY',
    includeProductIds: [],
    storeId,
  });
  const groceryIds = new Set(grocery.options.map((row) => row.id));
  const storageOption = grocery.options.find((row) => row.id === storageOnly.id);
  assert.equal(grocery.location, InventoryLocation.Main_Storage);
  assert.ok(storageOption);
  assert.equal(storageOption.prepOnHand, 4);
  assert.equal(storageOption.prepLocationName, 'Main Storage');
  assert.equal(groceryIds.has(butter.id), false);
  assert.equal(groceryIds.has(lotsOnly.id), false);
  assert.equal(groceryIds.has(floorOnly.id), false);

  const otherStore = await loadPrepIngredientOptions({
    department: 'DELI_KITCHEN',
    includeProductIds: [lemons.id, butter.id],
    storeId: `other-store-${stamp}`,
  });
  assert.deepEqual(otherStore.options, []);
});

test('saving a loaded BOM with no edits leaves the lines byte-identical', { skip: !hasDb }, async (t) => {
  if (!(await connectOrSkip(t))) return;

  const stamp = `bom-same-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const output = await prisma.product.create({
    data: {
      name: `PILOT WALKTHROUGH ${stamp}`,
      department: 'DELI_KITCHEN',
      standardCost: 5,
      retailPrice: 12,
      unitType: 'UNIT',
      isManufactured: true,
      receivePackSize: 4,
      splitFactor: 1,
    },
  });
  const butter = await prisma.product.create({
    data: {
      name: `BUTTER ISIGNY ${stamp}`,
      department: 'DAIRY',
      standardCost: 4,
      retailPrice: 8,
      unitType: 'UNIT',
    },
  });
  const lemons = await prisma.product.create({
    data: {
      name: `LEMONS 88 ${stamp}`,
      department: 'PRODUCE',
      standardCost: 2,
      retailPrice: 4,
      unitType: 'UNIT',
    },
  });
  const herb = await prisma.product.create({
    data: {
      name: `ZESTY HERB ${stamp}`,
      department: 'PRODUCE',
      standardCost: 1.5,
      retailPrice: 3,
      unitType: 'LBS',
    },
  });
  const productIds = [output.id, butter.id, lemons.id, herb.id];
  const recipe = await prisma.recipe.create({
    data: {
      name: output.name,
      category: 'Soup',
      outputProductId: output.id,
      yieldPortions: 4,
      targetRetailPrice: 12,
      laborHours: 0.5,
      laborRate: 17.6,
      packagingCostPerUnit: 0.25,
      instructions: 'Keep.',
      bomLines: {
        create: [
          {
            ingredientProductId: lemons.id,
            quantityRequired: 1,
            unit: 'UNIT',
            allowVariance: false,
            notes: 'keep-me',
          },
          {
            ingredientProductId: herb.id,
            quantityRequired: 2.5,
            unit: 'LBS',
            allowVariance: false,
            notes: 'keep-me',
          },
        ],
      },
    },
    include: { bomLines: { select: BOM_COLUMNS } },
  });

  t.after(async () => {
    setKitchenStaffTestAuth(null);
    await prisma.recipeBOM.deleteMany({ where: { recipeId: recipe.id } });
    await prisma.recipe.deleteMany({ where: { id: recipe.id } });
    await prisma.inventoryLot.deleteMany({ where: { productId: { in: productIds } } });
    await prisma.inventoryTransaction.deleteMany({ where: { productId: { in: productIds } } });
    await prisma.product.deleteMany({ where: { id: { in: productIds } } });
  });

  await prisma.inventoryTransaction.createMany({
    data: [
      {
        productId: butter.id,
        staffId: `staff-${stamp}`,
        qtyChange: 12,
        transactionType: 'Receive',
        fromLocation: InventoryLocation.External_Vendor,
        toLocation: InventoryLocation.Kitchen_Prep,
        unitCostAtTime: 4,
        referenceId: `SAME-${stamp}-butter`,
      },
      {
        productId: herb.id,
        staffId: `staff-${stamp}`,
        qtyChange: 6,
        transactionType: 'Receive',
        fromLocation: InventoryLocation.External_Vendor,
        toLocation: InventoryLocation.Kitchen_Prep,
        unitCostAtTime: 1.5,
        referenceId: `SAME-${stamp}-herb`,
      },
    ],
  });

  const before = await prisma.recipeBOM.findMany({
    where: { recipeId: recipe.id },
    orderBy: { id: 'asc' },
    select: BOM_COLUMNS,
  });
  assert.equal(before.length, 2);

  const storeId = await resolveInventoryStoreId();
  const loaded = await loadPrepIngredientOptions({
    department: output.department,
    includeProductIds: before.map((line) => line.ingredientProductId),
    storeId,
  });
  const merged = mergeAndPreselectBomIngredients({
    stockedOptions: loaded.options.filter((row) => row.inPrepStock),
    savedLines: before.map((line) => ({ productId: line.ingredientProductId })),
    resolvedById: new Map(loaded.options.map((row) => [row.id, row])),
  });
  assert.deepEqual(
    merged.lines.map((line) => line.productId),
    before.map((line) => line.ingredientProductId),
  );
  assert.equal(merged.lines.every((line) => line.resolvable), true);
  assert.equal(
    merged.lines.some((line) => line.productId === lemons.id),
    true,
  );
  assert.equal(
    merged.lines.some((line) => line.productId === butter.id),
    false,
  );

  setKitchenStaffTestAuth(async () => ({
    id: `chef-${stamp}`,
    name: 'Prep Chef',
    email: `chef-${stamp}@example.com`,
    role: 'DELI_CHEF',
    position: 'Kitchen',
    hourlyRate: null,
  }));

  const response = await PATCH(
    new NextRequest(`http://localhost/api/recipes/${recipe.id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: output.name,
        category: 'Soup',
        department: output.department,
        yieldPortions: 4,
        packSize: 4,
        splitFactor: 1,
        outputUnit: 'UNIT' satisfies UnitType,
        targetRetailPrice: 12,
        instructions: 'Keep.',
        laborHours: 0.5,
        laborRate: 17.6,
        packagingCostPerUnit: 0.25,
        ingredients: before.map((line, index) => ({
          productId: merged.lines[index]?.productId,
          quantity: line.quantityRequired,
          unit: line.unit,
        })),
      }),
    }),
    { params: Promise.resolve({ id: recipe.id }) },
  );
  const body = (await response.json()) as { success?: boolean; error?: string };
  assert.equal(response.status, 200, body.error ?? JSON.stringify(body));
  assert.equal(body.success, true);

  const after = await prisma.recipeBOM.findMany({
    where: { recipeId: recipe.id },
    orderBy: { id: 'asc' },
    select: BOM_COLUMNS,
  });
  assert.deepEqual(after, before);
});

test('an unknown ingredient product is a 400 on create and update', { skip: !hasDb }, async (t) => {
  if (!(await connectOrSkip(t))) return;

  const stamp = `bom-missing-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const missingId = randomUUID();
  const output = await prisma.product.create({
    data: {
      name: `Missing Output ${stamp}`,
      department: 'DELI_KITCHEN',
      standardCost: 5,
      retailPrice: 12,
      unitType: 'UNIT',
      isManufactured: true,
    },
  });
  const lemons = await prisma.product.create({
    data: {
      name: `Missing Lemons ${stamp}`,
      department: 'PRODUCE',
      standardCost: 2,
      retailPrice: 4,
      unitType: 'UNIT',
    },
  });
  const productIds = [output.id, lemons.id];
  const recipe = await prisma.recipe.create({
    data: {
      name: `Missing Recipe ${stamp}`,
      category: 'Soup',
      outputProductId: output.id,
      yieldPortions: 4,
      targetRetailPrice: 12,
      laborHours: 0,
      packagingCostPerUnit: 0,
      instructions: '',
      bomLines: {
        create: {
          ingredientProductId: lemons.id,
          quantityRequired: 1,
          unit: 'UNIT',
          allowVariance: false,
          notes: 'stay',
        },
      },
    },
  });

  t.after(async () => {
    setKitchenStaffTestAuth(null);
    await prisma.recipeBOM.deleteMany({ where: { recipeId: recipe.id } });
    await prisma.recipe.deleteMany({ where: { id: recipe.id } });
    await prisma.recipe.deleteMany({ where: { name: `Created ${stamp}` } });
    await prisma.product.deleteMany({ where: { id: { in: productIds } } });
    await prisma.product.deleteMany({ where: { name: `Created ${stamp}` } });
  });

  const before = await prisma.recipeBOM.findMany({
    where: { recipeId: recipe.id },
    select: BOM_COLUMNS,
  });

  setKitchenStaffTestAuth(async () => ({
    id: `chef-missing-${stamp}`,
    name: 'Prep Chef',
    email: `chef-missing-${stamp}@example.com`,
    role: 'DELI_CHEF',
    position: 'Kitchen',
    hourlyRate: null,
  }));

  const patched = await PATCH(
    new NextRequest(`http://localhost/api/recipes/${recipe.id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: `Missing Recipe ${stamp}`,
        department: 'DELI_KITCHEN',
        yieldPortions: 4,
        ingredients: [{ productId: missingId, quantity: 1, unit: 'UNIT' }],
      }),
    }),
    { params: Promise.resolve({ id: recipe.id }) },
  );
  const patchBody = (await patched.json()) as { success?: boolean; error?: string };
  assert.equal(patched.status, 400, patchBody.error ?? JSON.stringify(patchBody));
  assert.equal(patchBody.error, UNKNOWN_INGREDIENT_MESSAGE);
  assert.deepEqual(
    await prisma.recipeBOM.findMany({ where: { recipeId: recipe.id }, select: BOM_COLUMNS }),
    before,
  );

  const created = await POST(
    new NextRequest('http://localhost/api/recipes', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: `Created ${stamp}`,
        department: 'DELI_KITCHEN',
        yieldPortions: 4,
        ingredients: [{ productId: missingId, quantity: 1, unit: 'UNIT' }],
      }),
    }),
  );
  const createBody = (await created.json()) as { success?: boolean; error?: string };
  assert.equal(created.status, 400, createBody.error ?? JSON.stringify(createBody));
  assert.equal(createBody.error, UNKNOWN_INGREDIENT_MESSAGE);
  assert.equal(await prisma.recipe.count({ where: { name: `Created ${stamp}` } }), 0);
});

test('a real BOM edit keeps notes and allowVariance for an unchanged product', { skip: !hasDb }, async (t) => {
  if (!(await connectOrSkip(t))) return;

  const stamp = `bom-notes-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const output = await prisma.product.create({
    data: {
      name: `Notes Output ${stamp}`,
      department: 'DELI_KITCHEN',
      standardCost: 5,
      retailPrice: 12,
      unitType: 'UNIT',
      isManufactured: true,
    },
  });
  const lemons = await prisma.product.create({
    data: {
      name: `Notes Lemons ${stamp}`,
      department: 'PRODUCE',
      standardCost: 2,
      retailPrice: 4,
      unitType: 'UNIT',
    },
  });
  const butter = await prisma.product.create({
    data: {
      name: `Notes Butter ${stamp}`,
      department: 'DAIRY',
      standardCost: 4,
      retailPrice: 8,
      unitType: 'UNIT',
    },
  });
  const productIds = [output.id, lemons.id, butter.id];
  const recipe = await prisma.recipe.create({
    data: {
      name: `Notes Recipe ${stamp}`,
      category: 'Soup',
      outputProductId: output.id,
      yieldPortions: 4,
      targetRetailPrice: 12,
      laborHours: 0.5,
      laborRate: 17.6,
      packagingCostPerUnit: 0,
      instructions: 'Keep.',
      bomLines: {
        create: {
          ingredientProductId: lemons.id,
          quantityRequired: 1,
          unit: 'UNIT',
          allowVariance: false,
          notes: 'keep-lemons',
        },
      },
    },
  });

  t.after(async () => {
    setKitchenStaffTestAuth(null);
    await prisma.recipeBOM.deleteMany({ where: { recipeId: recipe.id } });
    await prisma.recipe.deleteMany({ where: { id: recipe.id } });
    await prisma.product.deleteMany({ where: { id: { in: productIds } } });
  });

  const before = await prisma.recipeBOM.findMany({
    where: { recipeId: recipe.id },
    select: BOM_COLUMNS,
  });
  assert.equal(before.length, 1);

  setKitchenStaffTestAuth(async () => ({
    id: `chef-notes-${stamp}`,
    name: 'Prep Chef',
    email: `chef-notes-${stamp}@example.com`,
    role: 'DELI_CHEF',
    position: 'Kitchen',
    hourlyRate: null,
  }));

  const response = await PATCH(
    new NextRequest(`http://localhost/api/recipes/${recipe.id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: `Notes Recipe ${stamp}`,
        category: 'Soup',
        department: 'DELI_KITCHEN',
        yieldPortions: 4,
        outputUnit: 'UNIT',
        targetRetailPrice: 12,
        instructions: 'Keep.',
        laborHours: 0.5,
        laborRate: 17.6,
        packagingCostPerUnit: 0,
        ingredients: [
          { productId: lemons.id, quantity: 4, unit: 'UNIT' },
          { productId: butter.id, quantity: 1, unit: 'UNIT' },
        ],
      }),
    }),
    { params: Promise.resolve({ id: recipe.id }) },
  );
  const body = (await response.json()) as { success?: boolean; error?: string };
  assert.equal(response.status, 200, body.error ?? JSON.stringify(body));

  const after = await prisma.recipeBOM.findMany({
    where: { recipeId: recipe.id },
    select: BOM_COLUMNS,
  });
  const lemon = after.find((line) => line.ingredientProductId === lemons.id);
  const butterLine = after.find((line) => line.ingredientProductId === butter.id);
  assert.equal(after.length, 2);
  assert.ok(lemon);
  assert.equal(lemon.quantityRequired, 4);
  assert.equal(lemon.allowVariance, false);
  assert.equal(lemon.notes, 'keep-lemons');
  assert.notEqual(lemon.id, before[0]?.id);
  assert.ok(butterLine);
  assert.equal(butterLine.quantityRequired, 1);
  assert.equal(butterLine.allowVariance, true);
  assert.equal(butterLine.notes, null);
});
