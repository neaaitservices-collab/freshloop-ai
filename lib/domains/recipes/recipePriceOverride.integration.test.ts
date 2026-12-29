import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { NextRequest } from 'next/server';
import { PATCH } from '@/app/api/recipes/[id]/route';
import { POST } from '@/app/api/recipes/route';
import { setManagerStaffTestAuth } from '@/lib/auth/managerStaffTestAuth';
import type { AuthSessionUser } from '@/lib/auth/staffSnapshot';
import { prisma } from '@/lib/domains/inventory/ledger';
import { canRunDbIntegrationTests } from '@/lib/testing/databaseTestGuard';
import type { RoleName } from '@/lib/utils/roles';

const hasDb = canRunDbIntegrationTests();

function editor(role: RoleName, stamp: string): AuthSessionUser {
  return {
    id: `recipe-price-${role}-${stamp}`,
    name: 'Recipe Editor',
    email: `recipe-price-${role}-${stamp}@example.com`,
    role,
    position: 'Staff',
    hourlyRate: null,
  };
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

test(
  'DELI_CHEF and STORE_MANAGER can create and edit recipes without changing catalog price fields',
  { skip: !hasDb },
  async (t) => {
    if (!(await connectOrSkip(t))) return;

    for (const role of ['DELI_CHEF', 'STORE_MANAGER'] as const) {
      const stamp = `price-${role}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
      const output = await prisma.product.create({
        data: {
          name: `Price Output ${stamp}`,
          department: 'DELI_KITCHEN',
          standardCost: 4.25,
          retailPrice: 11.5,
          regularRetailPrice: 11.5,
          targetMargin: 0.42,
          catalogActive: false,
          unitType: 'UNIT',
          isManufactured: true,
        },
      });
      const ingredient = await prisma.product.create({
        data: {
          name: `Price Lemons ${stamp}`,
          department: 'PRODUCE',
          standardCost: 2,
          retailPrice: 4,
          unitType: 'UNIT',
        },
      });
      const recipe = await prisma.recipe.create({
        data: {
          name: `Price Recipe ${stamp}`,
          category: 'Soup',
          outputProductId: output.id,
          yieldPortions: 4,
          targetRetailPrice: 11.5,
          laborHours: 0,
          packagingCostPerUnit: 0,
          instructions: '',
          bomLines: {
            create: {
              ingredientProductId: ingredient.id,
              quantityRequired: 1,
              unit: 'UNIT',
            },
          },
        },
      });

      t.after(async () => {
        setManagerStaffTestAuth(null);
        await prisma.recipeBOM.deleteMany({ where: { recipeId: recipe.id } });
        await prisma.recipe.deleteMany({ where: { id: recipe.id } });
        await prisma.recipe.deleteMany({ where: { name: `Created ${stamp}` } });
        await prisma.product.deleteMany({
          where: { id: { in: [output.id, ingredient.id] } },
        });
        await prisma.product.deleteMany({ where: { name: `Created ${stamp}` } });
      });

      setManagerStaffTestAuth(async () => editor(role, stamp));

      const created = await POST(
        new NextRequest('http://localhost/api/recipes', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            name: `Created ${stamp}`,
            department: 'DELI_KITCHEN',
            yieldPortions: 4,
            ingredients: [{ productId: ingredient.id, quantity: 1, unit: 'UNIT' }],
          }),
        })
      );
      const createdBody = (await created.json()) as { success?: boolean; error?: string };
      assert.equal(created.status, 200, createdBody.error ?? JSON.stringify(createdBody));
      assert.equal(createdBody.success, true);

      const overrideCreate = await POST(
        new NextRequest('http://localhost/api/recipes', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            name: `Override ${stamp}`,
            department: 'DELI_KITCHEN',
            yieldPortions: 4,
            targetRetailPrice: 19.99,
            ingredients: [{ productId: ingredient.id, quantity: 1, unit: 'UNIT' }],
          }),
        })
      );
      const overrideCreateBody = (await overrideCreate.json()) as { error?: string };
      assert.equal(overrideCreate.status, 403, overrideCreateBody.error);
      assert.match(overrideCreateBody.error ?? '', /admin/i);

      const patched = await PATCH(
        new NextRequest(`http://localhost/api/recipes/${recipe.id}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            name: `Price Recipe ${stamp}`,
            department: 'DELI_KITCHEN',
            yieldPortions: 5,
            ingredients: [{ productId: ingredient.id, quantity: 2, unit: 'UNIT' }],
          }),
        }),
        { params: Promise.resolve({ id: recipe.id }) }
      );
      const patchedBody = (await patched.json()) as { success?: boolean; error?: string };
      assert.equal(patched.status, 200, patchedBody.error ?? JSON.stringify(patchedBody));

      const overridePatch = await PATCH(
        new NextRequest(`http://localhost/api/recipes/${recipe.id}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            name: `Price Recipe ${stamp}`,
            department: 'DELI_KITCHEN',
            yieldPortions: 5,
            targetMarginPct: 55,
            ingredients: [{ productId: ingredient.id, quantity: 2, unit: 'UNIT' }],
          }),
        }),
        { params: Promise.resolve({ id: recipe.id }) }
      );
      assert.equal(overridePatch.status, 403);

      const after = await prisma.product.findUniqueOrThrow({ where: { id: output.id } });
      assert.equal(after.retailPrice, 11.5);
      assert.equal(after.regularRetailPrice, 11.5);
      assert.equal(after.targetMargin, 0.42);
      assert.equal(after.standardCost, 4.25);
      assert.equal(after.catalogActive, false);
    }
  }
);

test(
  'non-admin recipe create rejects a non-manufactured outputProductId',
  { skip: !hasDb },
  async (t) => {
    if (!(await connectOrSkip(t))) return;
    const stamp = `raw-out-${Date.now()}-${randomUUID().slice(0, 8)}`;
    const raw = await prisma.product.create({
      data: {
        name: `Raw Output ${stamp}`,
        department: 'PRODUCE',
        standardCost: 2,
        retailPrice: 5,
        unitType: 'UNIT',
        isManufactured: false,
      },
    });
    const ingredient = await prisma.product.create({
      data: {
        name: `Raw Lemons ${stamp}`,
        department: 'PRODUCE',
        standardCost: 2,
        retailPrice: 4,
        unitType: 'UNIT',
      },
    });
    t.after(async () => {
      setManagerStaffTestAuth(null);
      await prisma.recipe.deleteMany({ where: { name: `Raw Recipe ${stamp}` } });
      await prisma.product.deleteMany({ where: { id: { in: [raw.id, ingredient.id] } } });
    });

    setManagerStaffTestAuth(async () => editor('DELI_CHEF', stamp));
    const created = await POST(
      new NextRequest('http://localhost/api/recipes', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          name: `Raw Recipe ${stamp}`,
          department: 'DELI_KITCHEN',
          outputProductId: raw.id,
          yieldPortions: 4,
          ingredients: [{ productId: ingredient.id, quantity: 1, unit: 'UNIT' }],
        }),
      })
    );
    const body = (await created.json()) as { error?: string };
    assert.equal(created.status, 400, body.error);
    assert.match(body.error ?? '', /manufactured/i);
    const unchanged = await prisma.product.findUniqueOrThrow({ where: { id: raw.id } });
    assert.equal(unchanged.isManufactured, false);
    assert.equal(unchanged.retailPrice, 5);
  }
);

test('ADMIN recipe create still accepts a price override', { skip: !hasDb }, async (t) => {
  if (!(await connectOrSkip(t))) return;
  const stamp = `admin-price-${Date.now()}-${randomUUID().slice(0, 8)}`;
  const ingredient = await prisma.product.create({
    data: {
      name: `Admin Lemons ${stamp}`,
      department: 'PRODUCE',
      standardCost: 2,
      retailPrice: 4,
      unitType: 'UNIT',
    },
  });
  t.after(async () => {
    setManagerStaffTestAuth(null);
    const recipes = await prisma.recipe.findMany({
      where: { name: `Admin Recipe ${stamp}` },
      select: { id: true, outputProductId: true },
    });
    await prisma.recipeBOM.deleteMany({
      where: { recipeId: { in: recipes.map((recipe) => recipe.id) } },
    });
    await prisma.recipe.deleteMany({ where: { name: `Admin Recipe ${stamp}` } });
    await prisma.product.deleteMany({
      where: { id: { in: [ingredient.id, ...recipes.map((recipe) => recipe.outputProductId)] } },
    });
  });

  setManagerStaffTestAuth(async () => editor('ADMIN', stamp));
  const created = await POST(
    new NextRequest('http://localhost/api/recipes', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: `Admin Recipe ${stamp}`,
        department: 'DELI_KITCHEN',
        yieldPortions: 4,
        targetRetailPrice: 18.25,
        targetMarginPct: 45,
        ingredients: [{ productId: ingredient.id, quantity: 1, unit: 'UNIT' }],
      }),
    })
  );
  const body = (await created.json()) as {
    success?: boolean;
    error?: string;
    recipe?: { targetRetailPrice?: number; outputProduct?: { retailPrice?: number } };
  };
  assert.equal(created.status, 200, body.error ?? JSON.stringify(body));
  assert.equal(body.recipe?.targetRetailPrice, 18.25);
  assert.equal(body.recipe?.outputProduct?.retailPrice, 18.25);
});
