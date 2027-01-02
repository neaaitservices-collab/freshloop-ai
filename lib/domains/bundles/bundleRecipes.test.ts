import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { NextRequest } from 'next/server';
import {
  InventoryLocation,
  PosConnectionStatus,
  PosProvider,
  TransactionType,
} from '@prisma/client';
import { GET as listBundlesGet, POST as createBundlePost } from '@/app/api/admin/bundles/route';
import { PATCH as patchBundle } from '@/app/api/admin/bundles/[id]/route';
import { GET as searchComponentsGet } from '@/app/api/admin/bundles/component-search/route';
import { GET as pickerBundlesGet } from '@/app/api/admin/pos/matches/route';
import { setAdminStaffTestAuth } from '@/lib/auth/adminStaffTestAuth';
import type { AuthSessionUser } from '@/lib/auth/staffSnapshot';
import { prisma } from '@/lib/db/prisma';
import {
  createBundle,
  listBundles,
  searchBundleComponents,
  updateBundle,
} from '@/lib/domains/bundles/bundleRecipes';
import { executeBundleSale, getCurrentStock, getMovingAverageCost } from '@/lib/domains/inventory/ledger';
import { approvePosItemMatch } from '@/lib/domains/pos/approvePosMatch';
import { resolveOperationalWriteStoreContext } from '@/lib/domains/stores/operationalWriteStoreScope';
import {
  bundleRecipeBodySchema,
  bundleRecipeUpdateBodySchema,
} from '@/lib/security/schemas/bundleRecipe';
import { canRunDbIntegrationTests } from '@/lib/testing/databaseTestGuard';
import { ROLES } from '@/lib/utils/roles';

const hasDb = canRunDbIntegrationTests();

function staff(role: AuthSessionUser['role']): AuthSessionUser {
  return {
    id: `bundle-recipe-${role}`,
    name: role,
    email: `${role}@example.com`,
    role,
    position: 'Staff',
    hourlyRate: null,
  };
}

function jsonRequest(url: string, method: string, body?: unknown) {
  return new NextRequest(url, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function seedReceive(
  productId: string,
  qty: number,
  cost: number,
  referenceId: string,
  storeId?: string
) {
  const row = await prisma.inventoryTransaction.create({
    data: {
      productId,
      staffId: 'seed',
      qtyChange: qty,
      transactionType: TransactionType.Receive,
      fromLocation: InventoryLocation.External_Vendor,
      toLocation: InventoryLocation.Retail_Floor,
      unitCostAtTime: cost,
      referenceId,
      storeId,
    },
  });
  await prisma.inventoryLot.create({
    data: {
      productId,
      location: InventoryLocation.Retail_Floor,
      qtyRemaining: qty,
      unitCostAtTime: cost,
      receiveReferenceId: referenceId,
      receiveTransactionId: row.id,
      storeId,
    },
  });
}

test('bundle recipe schema rejects empty components, bad qty, duplicates, negative price, and unknown keys', () => {
  const base = {
    name: 'Salad kit',
    bundlePrice: 6.99,
    components: [{ productId: 'p1', quantity: 1 }],
  };
  assert.equal(bundleRecipeBodySchema.safeParse({ ...base, components: [] }).success, false);
  assert.equal(
    bundleRecipeBodySchema.safeParse({ ...base, components: [{ productId: 'p1', quantity: 0 }] })
      .success,
    false
  );
  assert.equal(
    bundleRecipeBodySchema.safeParse({ ...base, components: [{ productId: 'p1', quantity: -1 }] })
      .success,
    false
  );
  assert.equal(
    bundleRecipeBodySchema.safeParse({
      ...base,
      components: [
        { productId: 'p1', quantity: 1 },
        { productId: 'p1', quantity: 2 },
      ],
    }).success,
    false
  );
  assert.equal(bundleRecipeBodySchema.safeParse({ ...base, bundlePrice: -0.01 }).success, false);
  assert.equal(bundleRecipeBodySchema.safeParse({ ...base, extra: true }).success, false);
  assert.equal(
    bundleRecipeBodySchema.safeParse({
      ...base,
      components: Array.from({ length: 51 }, (_, index) => ({
        productId: `p${index}`,
        quantity: 1,
      })),
    }).success,
    false
  );
  assert.equal(bundleRecipeBodySchema.safeParse({ ...base, name: '   ' }).success, false);
  assert.equal(bundleRecipeUpdateBodySchema.safeParse({ ...base, isActive: true }).success, true);
});

test('bundle recipe routes are ADMIN only and have no DELETE', () => {
  const list = readFileSync('app/api/admin/bundles/route.ts', 'utf8');
  const patch = readFileSync('app/api/admin/bundles/[id]/route.ts', 'utf8');
  const search = readFileSync('app/api/admin/bundles/component-search/route.ts', 'utf8');
  assert.match(list, /requireAdminStaff\(\)/);
  assert.match(patch, /requireAdminStaff\(\)/);
  assert.match(search, /requireAdminStaff\(\)/);
  assert.doesNotMatch(list, /export async function DELETE/);
  assert.doesNotMatch(patch, /export async function DELETE/);
  const modal = readFileSync('components/features/admin/PosConnectionModal.tsx', 'utf8');
  assert.match(modal, /Bundles/);
  assert.match(modal, /\+ New bundle/);
  assert.match(modal, /Edit bundles/);
  assert.match(modal, /saveBundleMatch/);
  const editor = readFileSync('components/features/admin/BundleRecipeEditorModal.tsx', 'utf8');
  assert.match(editor, /Changes apply to future sales only/);
  assert.match(editor, /cost unknown/);
  assert.match(editor, /Cost incomplete/);
  assert.match(
    editor,
    /Square item\(s\) are linked. Their sales won't post until you relink them or reactivate this bundle./
  );
});

test('non-ADMIN gets 403 on every bundle recipe route', async () => {
  try {
    for (const role of ROLES) {
      setAdminStaffTestAuth(async () => staff(role));
      const list = await listBundlesGet();
      const created = await createBundlePost(
        jsonRequest('http://localhost/api/admin/bundles', 'POST', {
          name: 'Salad kit',
          bundlePrice: 6.99,
          components: [{ productId: 'p1', quantity: 1 }],
        })
      );
      const patched = await patchBundle(
        jsonRequest('http://localhost/api/admin/bundles/b1', 'PATCH', {
          name: 'Salad kit',
          bundlePrice: 6.99,
          isActive: true,
          components: [{ productId: 'p1', quantity: 1 }],
        }),
        { params: Promise.resolve({ id: 'b1' }) }
      );
      const searched = await searchComponentsGet(
        new NextRequest('http://localhost/api/admin/bundles/component-search?q=romaine')
      );
      if (role === 'ADMIN') {
        assert.notEqual(list.status, 403, role);
        assert.notEqual(created.status, 403, role);
        assert.notEqual(patched.status, 403, role);
        assert.notEqual(searched.status, 403, role);
      } else {
        assert.equal(list.status, 403, role);
        assert.equal(created.status, 403, role);
        assert.equal(patched.status, 403, role);
        assert.equal(searched.status, 403, role);
      }
    }
  } finally {
    setAdminStaffTestAuth(null);
  }
});

test('create, update, replace components, SKU generation, and duplicate SKU 409', { skip: !hasDb }, async (t) => {
  const stamp = `bundle-recipe-${Date.now()}`;
  const lettuce = await prisma.product.create({
    data: {
      name: `Romaine lettuce ${stamp}`,
      department: 'PRODUCE',
      unitType: 'UNIT',
      standardCost: 1.1,
      catalogActive: true,
    },
  });
  const tomato = await prisma.product.create({
    data: {
      name: `Roma tomatoes ${stamp}`,
      department: 'PRODUCE',
      unitType: 'UNIT',
      standardCost: 0.45,
      catalogActive: true,
    },
  });
  t.after(async () => {
    const bundles = await prisma.bundle.findMany({
      where: { name: { contains: stamp } },
      select: { id: true },
    });
    const ids = bundles.map((bundle) => bundle.id);
    if (ids.length > 0) {
      await prisma.bundleItem.deleteMany({ where: { bundleId: { in: ids } } });
      await prisma.bundle.deleteMany({ where: { id: { in: ids } } });
    }
    await prisma.product.deleteMany({ where: { id: { in: [lettuce.id, tomato.id] } } });
  });

  const created = await createBundle({
    name: `Salad kit ${stamp}`,
    bundlePrice: 6.99,
    components: [{ productId: lettuce.id, quantity: 1 }],
  });
  assert.equal(created.bundleSku.startsWith('BUNDLE-salad-kit-'), true);
  assert.equal(created.components.length, 1);
  assert.equal(created.isActive, true);

  const generatedAgain = await createBundle({
    name: `Salad kit ${stamp}`,
    bundlePrice: 6.99,
    components: [{ productId: lettuce.id, quantity: 1 }],
  });
  assert.notEqual(generatedAgain.bundleSku, created.bundleSku);

  await assert.rejects(
    () =>
      createBundle({
        name: `Dup ${stamp}`,
        bundleSku: created.bundleSku,
        bundlePrice: 6.99,
        components: [{ productId: lettuce.id, quantity: 1 }],
      }),
    /already exists/
  );

  setAdminStaffTestAuth(async () => staff('ADMIN'));
  const conflict = await createBundlePost(
    jsonRequest('http://localhost/api/admin/bundles', 'POST', {
      name: `Dup http ${stamp}`,
      bundleSku: created.bundleSku,
      bundlePrice: 6.99,
      components: [{ productId: lettuce.id, quantity: 1 }],
    })
  );
  setAdminStaffTestAuth(null);
  assert.equal(conflict.status, 409);

  const updated = await updateBundle(created.id, {
    name: `Salad kit ${stamp}`,
    bundleSku: created.bundleSku,
    bundlePrice: 7.49,
    isActive: true,
    components: [
      { productId: lettuce.id, quantity: 1 },
      { productId: tomato.id, quantity: 2 },
    ],
  });
  assert.equal(updated.bundlePrice, 7.49);
  assert.equal(updated.components.length, 2);
  const items = await prisma.bundleItem.findMany({
    where: { bundleId: created.id },
    select: { productId: true, quantity: true },
  });
  assert.equal(items.length, 2);
  assert.equal(items.find((item) => item.productId === tomato.id)?.quantity, 2);

  const listed = await listBundles();
  assert.equal(listed.some((bundle) => bundle.id === created.id), true);
});

test('sold bundle keeps SKU when an edit clears it and rejects a SKU change', { skip: !hasDb }, async (t) => {
  const stamp = `bundle-sku-lock-${Date.now()}`;
  const store = await prisma.store.create({ data: { slug: stamp, name: 'SKU lock store' } });
  const product = await prisma.product.create({
    data: { name: `SKU lock ${stamp}`, department: 'PRODUCE', catalogActive: true, standardCost: 1 },
  });
  await prisma.inventoryTransaction.create({
    data: {
      productId: product.id,
      staffId: 'seed',
      qtyChange: 5,
      transactionType: 'Receive',
      fromLocation: 'External_Vendor',
      toLocation: 'Retail_Floor',
      unitCostAtTime: 1,
      referenceId: `RCV-${stamp}`,
      storeId: store.id,
    },
  });
  const created = await createBundle({
    name: `SKU lock ${stamp}`,
    bundleSku: `LOCK-${stamp}`,
    bundlePrice: 4,
    components: [{ productId: product.id, quantity: 1 }],
  });
  t.after(async () => {
    await prisma.inventoryLotConsumption.deleteMany({ where: { productId: product.id } });
    await prisma.inventoryLot.deleteMany({ where: { productId: product.id } });
    await prisma.inventoryTransaction.deleteMany({ where: { productId: product.id } });
    await prisma.bundleItem.deleteMany({ where: { bundleId: created.id } });
    await prisma.bundle.delete({ where: { id: created.id } });
    await prisma.product.delete({ where: { id: product.id } });
    await prisma.store.delete({ where: { id: store.id } });
  });

  const { executeBundleSale } = await import('@/lib/domains/inventory/ledger');
  await executeBundleSale(created.id, `SALE-${stamp}`, {
    quantitySold: 1,
    staffId: 'test-staff',
    allowNegativeStock: true,
    storeId: store.id,
  });

  const kept = await updateBundle(created.id, {
    name: created.name,
    bundlePrice: created.bundlePrice,
    isActive: true,
    components: [{ productId: product.id, quantity: 1 }],
  });
  assert.equal(kept.bundleSku, created.bundleSku);

  await assert.rejects(
    () =>
      updateBundle(created.id, {
        name: created.name,
        bundleSku: `NEW-${stamp}`,
        bundlePrice: created.bundlePrice,
        isActive: true,
        components: [{ productId: product.id, quantity: 1 }],
      }),
    /SKU cannot change/
  );
});

test('create rejects inactive or merged products', { skip: !hasDb }, async (t) => {
  const stamp = `bundle-recipe-bad-${Date.now()}`;
  const inactive = await prisma.product.create({
    data: {
      name: `Inactive ${stamp}`,
      department: 'PRODUCE',
      catalogActive: false,
    },
  });
  const target = await prisma.product.create({
    data: { name: `Target ${stamp}`, department: 'PRODUCE', catalogActive: true },
  });
  const merged = await prisma.product.create({
    data: {
      name: `Merged ${stamp}`,
      department: 'PRODUCE',
      catalogActive: true,
      mergedIntoId: target.id,
    },
  });
  t.after(async () => {
    await prisma.product.deleteMany({ where: { id: { in: [merged.id, inactive.id, target.id] } } });
  });

  await assert.rejects(
    () =>
      createBundle({
        name: `Bad inactive ${stamp}`,
        bundlePrice: 1,
        components: [{ productId: inactive.id, quantity: 1 }],
      }),
    /active, unmerged/
  );
  await assert.rejects(
    () =>
      createBundle({
        name: `Bad merged ${stamp}`,
        bundlePrice: 1,
        components: [{ productId: merged.id, quantity: 1 }],
      }),
    /active, unmerged/
  );
});

test('component search returns moving-average cost used by executeBundleSale', { skip: !hasDb }, async (t) => {
  const stamp = `bundle-recipe-cost-${Date.now()}`;
  const priced = await prisma.product.create({
    data: {
      name: `Costed romaine ${stamp}`,
      department: 'PRODUCE',
      unitType: 'UNIT',
      standardCost: 1.1,
      catalogActive: true,
    },
  });
  const unknown = await prisma.product.create({
    data: {
      name: `Unknown cost ${stamp}`,
      department: 'PRODUCE',
      unitType: 'UNIT',
      catalogActive: true,
    },
  });
  await seedReceive(priced.id, 10, 1.1, `RCV-${stamp}`);
  t.after(async () => {
    await prisma.inventoryLot.deleteMany({ where: { productId: { in: [priced.id, unknown.id] } } });
    await prisma.inventoryTransaction.deleteMany({
      where: { productId: { in: [priced.id, unknown.id] } },
    });
    await prisma.product.deleteMany({ where: { id: { in: [priced.id, unknown.id] } } });
  });

  const writeCtx = await resolveOperationalWriteStoreContext();
  const mac = await getMovingAverageCost(priced.id, prisma, writeCtx.storeScope);
  const hits = await searchBundleComponents(`Costed romaine ${stamp}`);
  const hit = hits.find((row) => row.id === priced.id);
  assert.ok(hit);
  assert.equal(hit?.unitCost, Number(mac.toFixed(4)));
  assert.equal(hit?.unitType, 'UNIT');

  const unknownHits = await searchBundleComponents(`Unknown cost ${stamp}`);
  assert.equal(unknownHits.find((row) => row.id === unknown.id)?.unitCost, null);

  const inactive = await prisma.product.create({
    data: { name: `Hidden ${stamp}`, department: 'PRODUCE', catalogActive: false },
  });
  t.after(async () => {
    await prisma.product.delete({ where: { id: inactive.id } });
  });
  const hidden = await searchBundleComponents(`Hidden ${stamp}`);
  assert.equal(hidden.some((row) => row.id === inactive.id), false);
});

test('a bundle created in the editor sells through executeBundleSale and edit affects only future sales', { skip: !hasDb }, async (t) => {
  const stamp = `bundle-recipe-sale-${Date.now()}`;
  const store = await prisma.store.create({ data: { slug: stamp, name: 'Bundle recipe sale store' } });
  const lettuce = await prisma.product.create({
    data: {
      name: `Sale romaine ${stamp}`,
      department: 'PRODUCE',
      unitType: 'UNIT',
      standardCost: 1.1,
      retailPrice: 2,
      catalogActive: true,
    },
  });
  const tomato = await prisma.product.create({
    data: {
      name: `Sale tomato ${stamp}`,
      department: 'PRODUCE',
      unitType: 'UNIT',
      standardCost: 0.45,
      retailPrice: 1,
      catalogActive: true,
    },
  });
  await seedReceive(lettuce.id, 20, 1.1, `RCV-L-${stamp}`, store.id);
  await seedReceive(tomato.id, 20, 0.45, `RCV-T-${stamp}`, store.id);
  t.after(async () => {
    const bundles = await prisma.bundle.findMany({
      where: { name: { contains: stamp } },
      select: { id: true },
    });
    const ids = bundles.map((bundle) => bundle.id);
    await prisma.inventoryLotConsumption.deleteMany({
      where: { productId: { in: [lettuce.id, tomato.id] } },
    });
    await prisma.inventoryLot.deleteMany({ where: { productId: { in: [lettuce.id, tomato.id] } } });
    await prisma.inventoryTransaction.deleteMany({
      where: { productId: { in: [lettuce.id, tomato.id] } },
    });
    if (ids.length > 0) {
      await prisma.bundleItem.deleteMany({ where: { bundleId: { in: ids } } });
      await prisma.bundle.deleteMany({ where: { id: { in: ids } } });
    }
    await prisma.product.deleteMany({ where: { id: { in: [lettuce.id, tomato.id] } } });
    await prisma.store.delete({ where: { id: store.id } });
  });

  const created = await createBundle({
    name: `Sale salad ${stamp}`,
    bundleSku: `SALAD-${stamp}`,
    bundlePrice: 6.99,
    components: [
      { productId: lettuce.id, quantity: 1 },
      { productId: tomato.id, quantity: 2 },
    ],
  });

  const first = await executeBundleSale(created.id, `SALE-1-${stamp}`, {
    quantitySold: 1,
    staffId: 'test-staff',
    allowNegativeStock: true,
    storeId: store.id,
  });
  assert.equal(first.idempotent, false);
  assert.equal(await getCurrentStock(lettuce.id, InventoryLocation.Retail_Floor), 19);
  assert.equal(await getCurrentStock(tomato.id, InventoryLocation.Retail_Floor), 18);

  const firstRows = await prisma.inventoryTransaction.findMany({
    where: {
      productId: { in: [lettuce.id, tomato.id] },
      transactionType: TransactionType.POS_Sale,
      referenceId: `SALE-1-${stamp}`,
    },
    select: { id: true, productId: true, qtyChange: true, unitCostAtTime: true },
  });
  assert.equal(firstRows.length, 2);
  const lettuceFirst = firstRows.find((row) => row.productId === lettuce.id);
  assert.equal(lettuceFirst?.qtyChange, -1);

  await updateBundle(created.id, {
    name: created.name,
    bundleSku: created.bundleSku,
    bundlePrice: created.bundlePrice,
    isActive: true,
    components: [{ productId: lettuce.id, quantity: 3 }],
  });

  const unchanged = await prisma.inventoryTransaction.findMany({
    where: { id: { in: firstRows.map((row) => row.id) } },
    select: { id: true, qtyChange: true, unitCostAtTime: true },
  });
  assert.deepEqual(
    unchanged.map((row) => ({ id: row.id, qtyChange: row.qtyChange, unitCostAtTime: row.unitCostAtTime })),
    firstRows.map((row) => ({ id: row.id, qtyChange: row.qtyChange, unitCostAtTime: row.unitCostAtTime }))
  );

  await executeBundleSale(created.id, `SALE-2-${stamp}`, {
    quantitySold: 1,
    staffId: 'test-staff',
    allowNegativeStock: true,
    storeId: store.id,
  });
  assert.equal(await getCurrentStock(lettuce.id, InventoryLocation.Retail_Floor), 16);
  assert.equal(await getCurrentStock(tomato.id, InventoryLocation.Retail_Floor), 18);
});

test('deactivate keeps the bundle row and Square picker still lists only active bundles', { skip: !hasDb }, async (t) => {
  const stamp = `bundle-recipe-off-${Date.now()}`;
  const product = await prisma.product.create({
    data: { name: `Picker ${stamp}`, department: 'PRODUCE', catalogActive: true, standardCost: 1 },
  });
  const store = await prisma.store.create({ data: { slug: stamp, name: 'Bundle recipe store' } });
  const connection = await prisma.posConnection.create({
    data: { storeId: store.id, provider: PosProvider.SQUARE, status: PosConnectionStatus.CONNECTED },
  });
  t.after(async () => {
    const bundles = await prisma.bundle.findMany({
      where: { name: { contains: stamp } },
      select: { id: true },
    });
    const ids = bundles.map((bundle) => bundle.id);
    await prisma.posItemMatch.deleteMany({ where: { connectionId: connection.id } });
    await prisma.posConnection.delete({ where: { id: connection.id } });
    if (ids.length > 0) {
      await prisma.bundleItem.deleteMany({ where: { bundleId: { in: ids } } });
      await prisma.bundle.deleteMany({ where: { id: { in: ids } } });
    }
    await prisma.product.delete({ where: { id: product.id } });
    await prisma.store.delete({ where: { id: store.id } });
  });

  const created = await createBundle({
    name: `Picker bundle ${stamp}`,
    bundleSku: `PICK-${stamp}`,
    bundlePrice: 4,
    components: [{ productId: product.id, quantity: 1 }],
  });
  const match = await prisma.posItemMatch.create({
    data: {
      connectionId: connection.id,
      externalItemId: `ext-${stamp}`,
      externalName: 'Square salad',
      productId: null,
    },
  });
  await approvePosItemMatch({
    matchId: match.id,
    connectionId: connection.id,
    bundleId: created.id,
    storeId: store.id,
  });

  const deactivated = await updateBundle(created.id, {
    name: created.name,
    bundleSku: created.bundleSku,
    bundlePrice: created.bundlePrice,
    isActive: false,
    components: [{ productId: product.id, quantity: 1 }],
  });
  assert.equal(deactivated.isActive, false);
  assert.equal(deactivated.linkedSquareMatchCount, 1);
  const stillThere = await prisma.bundle.findUnique({
    where: { id: created.id },
    select: { id: true, isActive: true },
  });
  assert.equal(stillThere?.isActive, false);

  setAdminStaffTestAuth(async () => staff('ADMIN'));
  const picker = await pickerBundlesGet(
    new NextRequest('http://localhost/api/admin/pos/matches?bundles=1')
  );
  setAdminStaffTestAuth(null);
  const matchesRoute = readFileSync('app/api/admin/pos/matches/route.ts', 'utf8');
  assert.match(matchesRoute, /where: \{ isActive: true \}/);
  if (picker.status === 200) {
    const json = (await picker.json()) as { bundles?: Array<{ id: string }> };
    assert.equal(json.bundles?.some((bundle) => bundle.id === created.id), false);
  }
  const activePickerRows = await prisma.bundle.findMany({
    where: { isActive: true },
    select: { id: true },
  });
  assert.equal(activePickerRows.some((bundle) => bundle.id === created.id), false);

  await assert.rejects(
    () =>
      executeBundleSale(created.id, `INACTIVE-${stamp}`, {
        quantitySold: 1,
        staffId: 'test-staff',
        allowNegativeStock: true,
      }),
    /inactive/
  );
});
