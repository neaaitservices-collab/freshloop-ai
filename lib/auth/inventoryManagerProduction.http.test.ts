import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import test, { after, afterEach, before } from 'node:test';
import { NextRequest } from 'next/server';
import { canRunDbIntegrationTests } from '@/lib/testing/databaseTestGuard';

const nodeRequire = createRequire(import.meta.url);
const { registerHooks } = nodeRequire('node:module') as {
  registerHooks: (options: {
    resolve?: (
      specifier: string,
      context: { parentURL?: string },
      nextResolve: (specifier: string, context: { parentURL?: string }) => unknown
    ) => unknown;
    load?: (
      url: string,
      context: { format?: string },
      nextLoad: (url: string, context: { format?: string }) => unknown
    ) => unknown;
  }) => { deregister: () => void };
};

const projectRoot = process.cwd();
const stubUrl = pathToFileURL(
  path.join(projectRoot, 'lib/testing/inventoryManagerProductionAuthStub.mjs')
).href;
const authTsUrl = pathToFileURL(path.join(projectRoot, 'auth.ts')).href;

const authModuleHook = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '@/auth') {
      return { shortCircuit: true, url: stubUrl };
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url === authTsUrl) {
      return nextLoad(stubUrl, { ...context, format: 'module' });
    }
    return nextLoad(url, context);
  },
});

type RoleName =
  | 'ADMIN'
  | 'STORE_MANAGER'
  | 'INVENTORY_MANAGER'
  | 'RECEIVING_CLERK'
  | 'FLOOR_STAFF'
  | 'DELI_CHEF'
  | 'PRODUCTION_STAFF';

interface AuthStubModule {
  auth: () => Promise<{ user: { id: string; credentialVersion: number } } | null>;
  setAuthSession: (user: { id: string; credentialVersion: number } | null) => void;
  clearAuthSession: () => void;
}

type PrismaClient = typeof import('@/lib/db/prisma').prisma;
type InventoryLocationEnumType = (typeof import('@prisma/client'))['InventoryLocation'];
type ManufacturingOperationStatusEnumType =
  (typeof import('@prisma/client'))['ManufacturingOperationStatus'];
type TransactionType = import('@prisma/client').TransactionType;

let prisma: PrismaClient;
let authStub: AuthStubModule;
let storeId: string;
let createdStoreId: string | null = null;

let getManufacturing: typeof import('@/app/api/manufacturing/route').GET;
let postManufacturing: typeof import('@/app/api/manufacturing/route').POST;
let getBatch: typeof import('@/app/api/manufacturing/batch/route').GET;
let postBatch: typeof import('@/app/api/manufacturing/batch/route').POST;

let startProductionBatch: typeof import('@/lib/domains/manufacturing/productionBatchLifecycle').startProductionBatch;
let confirmProductionBatch: typeof import('@/lib/domains/manufacturing/productionBatchLifecycle').confirmProductionBatch;
let manufacturingBatchReferenceId: typeof import('@/lib/domains/manufacturing/batchReference').manufacturingBatchReferenceId;
let executeManufacturingBatch: typeof import('@/lib/domains/manufacturing/executeBatch').executeManufacturingBatch;

let InventoryLocationEnum: InventoryLocationEnumType;
let ManufacturingOperationStatusEnum: ManufacturingOperationStatusEnumType;
const TX_CONSUME = 'Production_Consume' as TransactionType;
const TX_OUTPUT = 'Production_Output' as TransactionType;

const staffIdsToDelete = new Set<string>();
let dbReady = false;
const MODULE_FRAGMENTS = [
  `${path.sep}auth.ts`,
  `${path.sep}lib${path.sep}auth${path.sep}session.`,
  `${path.sep}app${path.sep}api${path.sep}manufacturing`,
  `${path.sep}lib${path.sep}domains${path.sep}stores${path.sep}operationalStoreScope`,
  `${path.sep}lib${path.sep}domains${path.sep}stores${path.sep}storeStamp`,
  `${path.sep}lib${path.sep}domains${path.sep}stores${path.sep}activeStore`,
];

function bustCachedHandlerModules() {
  for (const key of Object.keys(require.cache)) {
    if (MODULE_FRAGMENTS.some((fragment) => key.includes(fragment))) {
      delete require.cache[key];
    }
  }
}

async function reloadRouteHandlers() {
  bustCachedHandlerModules();
  const manufacturingRoute = await import('@/app/api/manufacturing/route');
  getManufacturing = manufacturingRoute.GET;
  postManufacturing = manufacturingRoute.POST;
  const batchRoute = await import('@/app/api/manufacturing/batch/route');
  getBatch = batchRoute.GET;
  postBatch = batchRoute.POST;
}

function setActiveStoreCookieTest(value: string | null) {
  (
    globalThis as { __freshloopActiveStoreCookieTest?: string | null }
  ).__freshloopActiveStoreCookieTest = value;
}

function jsonPost(url: string, body: unknown) {
  return new NextRequest(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

async function assertSuccess(res: Response, label: string) {
  const bodyText = await res.text();
  assert.ok(
    res.status >= 200 && res.status < 300,
    `${label}: expected 2xx, got ${res.status}: ${bodyText}`
  );
  return bodyText.length > 0 ? (JSON.parse(bodyText) as Record<string, unknown>) : null;
}

async function assertStatus(res: Response, expected: number, label: string) {
  const bodyText = await res.text();
  assert.equal(res.status, expected, `${label}: ${bodyText}`);
}

async function createStaffUser(input: {
  role: RoleName;
  extraRoles?: RoleName[];
  credentialVersion?: number;
  deactivatedAt?: Date | null;
  storeId?: string;
}): Promise<string> {
  const id = randomUUID();
  await prisma.user.create({
    data: {
      id,
      name: `Mfg HTTP ${input.role}`,
      email: `mfg-http-${id}@freshloop.test`,
      passwordHash: '$2a$10$placeholder.hash.for.tests.only',
      position: 'Staff',
      role: input.role,
      extraRoles: input.extraRoles ?? [],
      credentialVersion: input.credentialVersion ?? 0,
      deactivatedAt: input.deactivatedAt ?? null,
      storeId: input.storeId ?? storeId,
    },
  });
  staffIdsToDelete.add(id);
  return id;
}

function signInStaff(id: string, credentialVersion = 0) {
  authStub.setAuthSession({ id, credentialVersion });
}

type SeededFifo = {
  ingredient: { id: string };
  output: { id: string };
  recipe: { id: string };
  stamp: string;
};

async function seedFifoBatch(stamp: string): Promise<SeededFifo> {
  const ingredient = await prisma.product.create({
    data: {
      name: `Mfg Ing ${stamp}`,
      department: 'PRODUCE',
      standardCost: 1,
      retailPrice: 4,
      shelfLifeDays: 5,
      unitType: 'UNIT',
    },
  });
  const output = await prisma.product.create({
    data: {
      name: `Mfg Out ${stamp}`,
      department: 'DELI_KITCHEN',
      standardCost: 1,
      retailPrice: 10,
      shelfLifeDays: 3,
      unitType: 'UNIT',
      isManufactured: true,
    },
  });
  const recipe = await prisma.recipe.create({
    data: {
      name: `Mfg Recipe ${stamp}`,
      outputProductId: output.id,
      yieldPortions: 2,
      targetRetailPrice: 10,
      laborHours: 0,
      packagingCostPerUnit: 0,
      instructions: '',
      bomLines: {
        create: {
          ingredientProductId: ingredient.id,
          quantityRequired: 2,
          unit: 'UNIT',
          allowVariance: true,
        },
      },
    },
  });
  const prepQty = 16;
  await prisma.inventoryLot.create({
    data: {
      productId: ingredient.id,
      location: InventoryLocationEnum.Kitchen_Prep,
      qtyRemaining: prepQty,
      unitCostAtTime: 2,
      storeId,
    },
  });
  await prisma.inventoryTransaction.create({
    data: {
      productId: ingredient.id,
      staffId: 'mfg-http-fixture',
      qtyChange: prepQty,
      transactionType: 'Receive',
      fromLocation: InventoryLocationEnum.External_Vendor,
      toLocation: InventoryLocationEnum.Kitchen_Prep,
      unitCostAtTime: 2,
      referenceId: `MFG-HTTP-${stamp}`,
      storeId,
    },
  });
  return { ingredient, output, recipe, stamp };
}

async function teardownSeeded(
  seeded: SeededFifo,
  operationIds: string[],
  referenceIds: string[]
) {
  const productIds = [seeded.ingredient.id, seeded.output.id];
  await prisma.manufacturingOperation.deleteMany({ where: { id: { in: operationIds } } });
  await prisma.inventoryLot.deleteMany({ where: { productId: { in: productIds } } });
  await prisma.inventoryTransaction.deleteMany({
    where: {
      OR: [
        { productId: { in: productIds } },
        { referenceId: { in: referenceIds } },
        { referenceId: { startsWith: 'MFG-HTTP-' } },
      ],
    },
  });
  await prisma.recipeBOM.deleteMany({ where: { recipeId: seeded.recipe.id } });
  await prisma.recipe.delete({ where: { id: seeded.recipe.id } });
  await prisma.product.deleteMany({ where: { id: { in: productIds } } });
}

async function fetchBatch(operationId: string) {
  return prisma.manufacturingOperation.findUnique({
    where: { id: operationId },
    select: { status: true, storeId: true, staffId: true },
  });
}

async function ledgerRowsForOperation(operationId: string) {
  const referenceId = manufacturingBatchReferenceId(operationId);
  return prisma.inventoryTransaction.findMany({
    where: {
      OR: [{ referenceId }, { referenceId: `${referenceId}-VOID` }],
    },
  });
}

async function prepareDraftBatch(staffId: string, recipeId: string, operationId: string) {
  await startProductionBatch({ operationId, recipeId, staffId });
  const batch = await fetchBatch(operationId);
  assert.equal(batch?.status, ManufacturingOperationStatusEnum.draft);
  assert.equal(batch?.storeId ?? storeId, storeId);
}

async function prepareConfirmedBatch(
  staffId: string,
  recipeId: string,
  operationId: string,
  batchOutput = 2
) {
  await prepareDraftBatch(staffId, recipeId, operationId);
  await confirmProductionBatch({
    operationId,
    staffId,
    payload: { recipe_id: recipeId, batch_output: batchOutput },
  });
  const batch = await fetchBatch(operationId);
  assert.equal(batch?.status, ManufacturingOperationStatusEnum.confirmed);
}

async function preparePostedBatchViaHttp(
  actorId: string,
  seeded: SeededFifo,
  operationId: string
) {
  await prepareConfirmedBatch(actorId, seeded.recipe.id, operationId);
  await reloadRouteHandlers();
  signInStaff(actorId);
  const res = await postBatch(
    jsonPost('http://localhost/api/manufacturing/batch', {
      action: 'post',
      operation_id: operationId,
    })
  );
  await assertSuccess(res, 'fixture post');
  const batch = await fetchBatch(operationId);
  assert.equal(batch?.status, ManufacturingOperationStatusEnum.posted);
  const ref = manufacturingBatchReferenceId(operationId);
  const rows = await prisma.inventoryTransaction.findMany({ where: { referenceId: ref } });
  const consume = rows.filter((r) => r.transactionType === TX_CONSUME);
  const output = rows.filter((r) => r.transactionType === TX_OUTPUT);
  assert.equal(consume.length, 1);
  assert.equal(output.length, 1);
  assert.equal(batch?.storeId ?? storeId, storeId);
}

async function preparePostedBatchViaDomain(
  staffId: string,
  staffRole: RoleName,
  seeded: SeededFifo,
  operationId: string
) {
  await prepareConfirmedBatch(staffId, seeded.recipe.id, operationId);
  await executeManufacturingBatch({
    operationId,
    staffId,
    staffRole,
    recipeId: seeded.recipe.id,
    batchOutput: 2,
    enforceStockCheck: true,
  });
  const batch = await fetchBatch(operationId);
  assert.equal(batch?.status, ManufacturingOperationStatusEnum.posted);
}

function skipWithoutDatabase(t: { skip: (message?: string) => void }) {
  if (!canRunDbIntegrationTests()) {
    t.skip('Database unreachable.');
    return true;
  }
  if (!dbReady) {
    if (process.env.CI === 'true') {
      throw new Error('Database unreachable under CI.');
    }
    t.skip('Database unreachable.');
    return true;
  }
  return false;
}

before(async () => {
  bustCachedHandlerModules();
  const stubMod = (await import(stubUrl)) as AuthStubModule;
  authStub = stubMod;
  const prismaMod = await import('@/lib/db/prisma');
  prisma = prismaMod.prisma;
  const prismaClient = await import('@prisma/client');
  InventoryLocationEnum = prismaClient.InventoryLocation;
  ManufacturingOperationStatusEnum = prismaClient.ManufacturingOperationStatus;
  const lifecycle = await import('@/lib/domains/manufacturing/productionBatchLifecycle');
  startProductionBatch = lifecycle.startProductionBatch;
  confirmProductionBatch = lifecycle.confirmProductionBatch;
  const batchRef = await import('@/lib/domains/manufacturing/batchReference');
  manufacturingBatchReferenceId = batchRef.manufacturingBatchReferenceId;
  const execute = await import('@/lib/domains/manufacturing/executeBatch');
  executeManufacturingBatch = execute.executeManufacturingBatch;
  if (!canRunDbIntegrationTests()) {
    return;
  }
  try {
    await prisma.$connect();
  } catch {
    return;
  }
  dbReady = true;
  const activeStore = await import('@/lib/domains/stores/activeStore');
  const defaultId = await activeStore.getDefaultStoreId(prisma);
  if (!defaultId) {
    const created = await prisma.store.create({
      data: {
        name: 'Mfg HTTP CI Store',
        slug: `mfg-http-ci-${Date.now()}`,
        timezone: 'America/Toronto',
      },
    });
    storeId = created.id;
    createdStoreId = created.id;
  } else {
    storeId = defaultId;
  }
  setActiveStoreCookieTest(storeId);
  await reloadRouteHandlers();
});

after(async () => {
  authStub.clearAuthSession();
  setActiveStoreCookieTest(null);
  if (dbReady) {
    if (staffIdsToDelete.size > 0) {
      await prisma.user.deleteMany({ where: { id: { in: [...staffIdsToDelete] } } });
    }
    if (createdStoreId) {
      await prisma.store.delete({ where: { id: createdStoreId } });
    }
  }
  authModuleHook.deregister();
});

afterEach(() => {
  authStub.clearAuthSession();
});

test('primary INVENTORY_MANAGER cannot post, cancel or void manufacturing batches', async (t) => {
  if (skipWithoutDatabase(t)) return;
  const staffId = await createStaffUser({ role: 'INVENTORY_MANAGER' });
  const chefId = await createStaffUser({ role: 'DELI_CHEF' });
  const seeded = await seedFifoBatch(`im-post-${Date.now()}`);
  const legacyOpId = randomUUID();
  const batchOpId = randomUUID();
  const draftOpId = randomUUID();
  const confirmedOpId = randomUUID();
  const postedOpId = randomUUID();
  const refs = [
    manufacturingBatchReferenceId(batchOpId),
    manufacturingBatchReferenceId(legacyOpId),
    manufacturingBatchReferenceId(postedOpId),
    `${manufacturingBatchReferenceId(postedOpId)}-VOID`,
  ];
  t.after(() =>
    teardownSeeded(seeded, [legacyOpId, batchOpId, draftOpId, confirmedOpId, postedOpId], refs)
  );

  await prepareConfirmedBatch(chefId, seeded.recipe.id, batchOpId);
  await prepareDraftBatch(chefId, seeded.recipe.id, draftOpId);
  await prepareConfirmedBatch(chefId, seeded.recipe.id, confirmedOpId);
  await preparePostedBatchViaDomain(chefId, 'DELI_CHEF', seeded, postedOpId);

  await reloadRouteHandlers();
  signInStaff(staffId);

  const legacyRes = await postManufacturing(
    jsonPost('http://localhost/api/manufacturing', {
      operation_id: legacyOpId,
      recipe_id: seeded.recipe.id,
      batch_output: 2,
    })
  );
  await assertStatus(legacyRes, 403, 'legacy post');

  const batchRes = await postBatch(
    jsonPost('http://localhost/api/manufacturing/batch', {
      action: 'post',
      operation_id: batchOpId,
    })
  );
  await assertStatus(batchRes, 403, 'batch post');

  const cancelDraft = await postBatch(
    jsonPost('http://localhost/api/manufacturing/batch', {
      action: 'void',
      operation_id: draftOpId,
    })
  );
  await assertStatus(cancelDraft, 403, 'cancel draft');

  const cancelConfirmed = await postBatch(
    jsonPost('http://localhost/api/manufacturing/batch', {
      action: 'void',
      operation_id: confirmedOpId,
    })
  );
  await assertStatus(cancelConfirmed, 403, 'cancel confirmed');

  const voidRes = await postBatch(
    jsonPost('http://localhost/api/manufacturing/batch', {
      action: 'void',
      operation_id: postedOpId,
    })
  );
  await assertStatus(voidRes, 403, 'void posted');
});

test('primary INVENTORY_MANAGER cannot start, confirm, or read manufacturing routes', async (t) => {
  if (skipWithoutDatabase(t)) return;
  const staffId = await createStaffUser({ role: 'INVENTORY_MANAGER' });
  const seeded = await seedFifoBatch(`im-forbid-${Date.now()}`);
  const opId = randomUUID();
  t.after(() => teardownSeeded(seeded, [opId], []));

  await reloadRouteHandlers();
  signInStaff(staffId);

  const start = await postBatch(
    jsonPost('http://localhost/api/manufacturing/batch', {
      action: 'start',
      operation_id: opId,
      recipe_id: seeded.recipe.id,
    })
  );
  await assertStatus(start, 403, 'start');
  assert.equal(await prisma.manufacturingOperation.count({ where: { id: opId } }), 0);

  const confirm = await postBatch(
    jsonPost('http://localhost/api/manufacturing/batch', {
      action: 'confirm',
      operation_id: opId,
      recipe_id: seeded.recipe.id,
      batch_output: 2,
    })
  );
  await assertStatus(confirm, 403, 'confirm');

  const getMfg = await getManufacturing();
  await assertStatus(getMfg, 403, 'GET manufacturing');
  const getB = await getBatch();
  await assertStatus(getB, 403, 'GET batch');
});

test('INVENTORY_MANAGER with extra PRODUCTION_STAFF may start and confirm', async (t) => {
  if (skipWithoutDatabase(t)) return;
  const staffId = await createStaffUser({
    role: 'INVENTORY_MANAGER',
    extraRoles: ['PRODUCTION_STAFF'],
  });
  const seeded = await seedFifoBatch(`im-extra-${Date.now()}`);
  const opId = randomUUID();
  t.after(() => teardownSeeded(seeded, [opId], []));

  await reloadRouteHandlers();
  signInStaff(staffId);

  const start = await postBatch(
    jsonPost('http://localhost/api/manufacturing/batch', {
      action: 'start',
      operation_id: opId,
      recipe_id: seeded.recipe.id,
    })
  );
  await assertSuccess(start, 'start');
  assert.equal((await fetchBatch(opId))?.status, ManufacturingOperationStatusEnum.draft);

  const confirm = await postBatch(
    jsonPost('http://localhost/api/manufacturing/batch', {
      action: 'confirm',
      operation_id: opId,
      recipe_id: seeded.recipe.id,
      batch_output: 2,
    })
  );
  await assertSuccess(confirm, 'confirm');
  assert.equal((await fetchBatch(opId))?.status, ManufacturingOperationStatusEnum.confirmed);
});

test('PRODUCTION_STAFF with extra INVENTORY_MANAGER still cannot post batches', async (t) => {
  if (skipWithoutDatabase(t)) return;
  const staffId = await createStaffUser({
    role: 'PRODUCTION_STAFF',
    extraRoles: ['INVENTORY_MANAGER'],
  });
  const seeded = await seedFifoBatch(`ps-extra-${Date.now()}`);
  const legacyOpId = randomUUID();
  const batchOpId = randomUUID();
  const refs = [
    manufacturingBatchReferenceId(legacyOpId),
    manufacturingBatchReferenceId(batchOpId),
  ];
  t.after(() => teardownSeeded(seeded, [legacyOpId, batchOpId], refs));

  await prepareConfirmedBatch(staffId, seeded.recipe.id, batchOpId);
  await reloadRouteHandlers();
  signInStaff(staffId);

  const legacyPost = await postManufacturing(
    jsonPost('http://localhost/api/manufacturing', {
      operation_id: legacyOpId,
      recipe_id: seeded.recipe.id,
      batch_output: 2,
    })
  );
  await assertStatus(legacyPost, 403, 'legacy post');

  const batchPost = await postBatch(
    jsonPost('http://localhost/api/manufacturing/batch', {
      action: 'post',
      operation_id: batchOpId,
    })
  );
  await assertStatus(batchPost, 403, 'batch post');
});

test('FLOOR_STAFF and RECEIVING_CLERK cannot post, cancel or void', async (t) => {
  if (skipWithoutDatabase(t)) return;
  const seeded = await seedFifoBatch(`floor-rcv-${Date.now()}`);
  const draftId = randomUUID();
  const postedId = randomUUID();
  const setupStaff = await createStaffUser({ role: 'DELI_CHEF' });
  t.after(() =>
    teardownSeeded(seeded, [draftId, postedId], [
      manufacturingBatchReferenceId(postedId),
    ])
  );
  await prepareDraftBatch(setupStaff, seeded.recipe.id, draftId);
  await preparePostedBatchViaHttp(setupStaff, seeded, postedId);

  for (const role of ['FLOOR_STAFF', 'RECEIVING_CLERK'] as const) {
    const actorId = await createStaffUser({ role });
    await reloadRouteHandlers();
    signInStaff(actorId);

    const beforeDraft = await fetchBatch(draftId);
    const beforePosted = await fetchBatch(postedId);
    const ledgerBefore = await ledgerRowsForOperation(postedId);

    const legacyPost = await postManufacturing(
      jsonPost('http://localhost/api/manufacturing', {
        operation_id: randomUUID(),
        recipe_id: seeded.recipe.id,
        batch_output: 2,
      })
    );
    await assertStatus(legacyPost, 403, `${role} legacy post`);

    for (const body of [
      { action: 'post' as const, operation_id: randomUUID() },
      { action: 'void' as const, operation_id: draftId },
      { action: 'void' as const, operation_id: postedId },
    ]) {
      const res = await postBatch(jsonPost('http://localhost/api/manufacturing/batch', body));
      await assertStatus(res, 403, `${role} ${body.action}`);
    }

    assert.deepEqual(await fetchBatch(draftId), beforeDraft);
    assert.deepEqual(await fetchBatch(postedId), beforePosted);
    assert.deepEqual(await ledgerRowsForOperation(postedId), ledgerBefore);
  }
});

test('PRODUCTION_STAFF cannot post, cancel or void production batches', async (t) => {
  if (skipWithoutDatabase(t)) return;
  const staffId = await createStaffUser({ role: 'PRODUCTION_STAFF' });
  const seeded = await seedFifoBatch(`ps-deny-${Date.now()}`);
  const draftId = randomUUID();
  const postedId = randomUUID();
  t.after(() =>
    teardownSeeded(seeded, [draftId, postedId], [manufacturingBatchReferenceId(postedId)])
  );
  await prepareDraftBatch(staffId, seeded.recipe.id, draftId);
  await preparePostedBatchViaDomain(staffId, 'DELI_CHEF', seeded, postedId);

  await reloadRouteHandlers();
  signInStaff(staffId);

  const beforeDraft = await fetchBatch(draftId);
  const beforePosted = await fetchBatch(postedId);
  const ledgerBefore = await ledgerRowsForOperation(postedId);

  const legacyPost = await postManufacturing(
    jsonPost('http://localhost/api/manufacturing', {
      operation_id: randomUUID(),
      recipe_id: seeded.recipe.id,
      batch_output: 2,
    })
  );
  await assertStatus(legacyPost, 403, 'production staff legacy post');

  const batchPost = await postBatch(
    jsonPost('http://localhost/api/manufacturing/batch', {
      action: 'post',
      operation_id: randomUUID(),
    })
  );
  await assertStatus(batchPost, 403, 'production staff batch post');

  const cancel = await postBatch(
    jsonPost('http://localhost/api/manufacturing/batch', {
      action: 'void',
      operation_id: draftId,
    })
  );
  await assertStatus(cancel, 403, 'production staff cancel');

  const voidPosted = await postBatch(
    jsonPost('http://localhost/api/manufacturing/batch', {
      action: 'void',
      operation_id: postedId,
    })
  );
  await assertStatus(voidPosted, 403, 'production staff void');

  assert.deepEqual(await fetchBatch(draftId), beforeDraft);
  assert.deepEqual(await fetchBatch(postedId), beforePosted);
  assert.deepEqual(await ledgerRowsForOperation(postedId), ledgerBefore);
});

test('PRODUCTION_STAFF can start a batch and it stays unposted', async (t) => {
  if (skipWithoutDatabase(t)) return;
  const staffId = await createStaffUser({ role: 'PRODUCTION_STAFF' });
  const seeded = await seedFifoBatch(`ps-start-${Date.now()}`);
  const startOpId = randomUUID();
  t.after(() => teardownSeeded(seeded, [startOpId], []));

  await reloadRouteHandlers();
  signInStaff(staffId);

  const executeRes = await postManufacturing(
    jsonPost('http://localhost/api/manufacturing', {
      operation_id: randomUUID(),
      recipe_id: seeded.recipe.id,
      batch_output: 2,
    })
  );
  await assertStatus(executeRes, 403, 'production staff execute');

  const startRes = await postBatch(
    jsonPost('http://localhost/api/manufacturing/batch', {
      action: 'start',
      operation_id: startOpId,
      recipe_id: seeded.recipe.id,
    })
  );
  await assertSuccess(startRes, 'production staff start');
  const started = await fetchBatch(startOpId);
  assert.equal(started?.status, ManufacturingOperationStatusEnum.draft);
  assert.equal((await ledgerRowsForOperation(startOpId)).length, 0);
});

test('PRODUCTION_STAFF start and confirm stays unposted until a same-store DELI_CHEF posts', async (t) => {
  if (skipWithoutDatabase(t)) return;
  const staffId = await createStaffUser({ role: 'PRODUCTION_STAFF' });
  const chefId = await createStaffUser({ role: 'DELI_CHEF' });
  const otherStore =
    (await prisma.store.findFirst({
      where: { id: { not: storeId } },
      select: { id: true },
    })) ??
    (await prisma.store.create({
      data: {
        name: `Mfg HTTP Other ${Date.now()}`,
        slug: `mfg-http-other-${Date.now()}`,
        timezone: 'America/Toronto',
      },
      select: { id: true },
    }));
  const otherChefId = await createStaffUser({ role: 'DELI_CHEF', storeId: otherStore.id });
  const seeded = await seedFifoBatch(`ps-handoff-${Date.now()}`);
  const opId = randomUUID();
  t.after(async () => {
    await teardownSeeded(seeded, [opId], [manufacturingBatchReferenceId(opId)]);
  });

  await reloadRouteHandlers();
  signInStaff(staffId);

  const startRes = await postBatch(
    jsonPost('http://localhost/api/manufacturing/batch', {
      action: 'start',
      operation_id: opId,
      recipe_id: seeded.recipe.id,
    })
  );
  await assertSuccess(startRes, 'production staff start');

  const confirmRes = await postBatch(
    jsonPost('http://localhost/api/manufacturing/batch', {
      action: 'confirm',
      operation_id: opId,
      recipe_id: seeded.recipe.id,
      batch_output: 2,
      notes: 'handoff confirm',
    })
  );
  await assertSuccess(confirmRes, 'production staff confirm');
  assert.equal((await fetchBatch(opId))?.status, ManufacturingOperationStatusEnum.confirmed);
  assert.equal((await ledgerRowsForOperation(opId)).length, 0);

  const staffPost = await postBatch(
    jsonPost('http://localhost/api/manufacturing/batch', {
      action: 'post',
      operation_id: opId,
    })
  );
  await assertStatus(staffPost, 403, 'production staff cannot post handoff');
  assert.equal((await fetchBatch(opId))?.status, ManufacturingOperationStatusEnum.confirmed);
  assert.equal((await ledgerRowsForOperation(opId)).length, 0);

  signInStaff(otherChefId);
  const otherStorePost = await postBatch(
    jsonPost('http://localhost/api/manufacturing/batch', {
      action: 'post',
      operation_id: opId,
    })
  );
  await assertStatus(otherStorePost, 404, 'other-store chef post');
  assert.equal((await fetchBatch(opId))?.status, ManufacturingOperationStatusEnum.confirmed);
  assert.equal((await ledgerRowsForOperation(opId)).length, 0);

  signInStaff(chefId);
  const chefPost = await postBatch(
    jsonPost('http://localhost/api/manufacturing/batch', {
      action: 'post',
      operation_id: opId,
    })
  );
  await assertSuccess(chefPost, 'same-store chef post');
  assert.equal((await fetchBatch(opId))?.status, ManufacturingOperationStatusEnum.posted);
  const ledger = await ledgerRowsForOperation(opId);
  assert.equal(ledger.filter((row) => row.transactionType === TX_CONSUME).length, 1);
  assert.equal(ledger.filter((row) => row.transactionType === TX_OUTPUT).length, 1);
});

test('DELI_CHEF may post and cancel unposted batches but cannot void posted batches', async (t) => {
  if (skipWithoutDatabase(t)) return;
  const staffId = await createStaffUser({ role: 'DELI_CHEF' });
  const seeded = await seedFifoBatch(`deli-${Date.now()}`);
  const legacyOpId = randomUUID();
  const batchOpId = randomUUID();
  const draftId = randomUUID();
  const postedId = randomUUID();
  const refs = [
    manufacturingBatchReferenceId(legacyOpId),
    manufacturingBatchReferenceId(batchOpId),
    manufacturingBatchReferenceId(postedId),
  ];
  t.after(() =>
    teardownSeeded(seeded, [legacyOpId, batchOpId, draftId, postedId], refs)
  );

  await prepareConfirmedBatch(staffId, seeded.recipe.id, batchOpId);
  await prepareDraftBatch(staffId, seeded.recipe.id, draftId);
  await preparePostedBatchViaHttp(staffId, seeded, postedId);

  await reloadRouteHandlers();
  signInStaff(staffId);

  const legacyPost = await postManufacturing(
    jsonPost('http://localhost/api/manufacturing', {
      operation_id: legacyOpId,
      recipe_id: seeded.recipe.id,
      batch_output: 2,
    })
  );
  await assertSuccess(legacyPost, 'deli legacy post');

  const batchPost = await postBatch(
    jsonPost('http://localhost/api/manufacturing/batch', {
      action: 'post',
      operation_id: batchOpId,
    })
  );
  await assertSuccess(batchPost, 'deli batch post');

  const cancel = await postBatch(
    jsonPost('http://localhost/api/manufacturing/batch', {
      action: 'void',
      operation_id: draftId,
    })
  );
  await assertSuccess(cancel, 'deli cancel draft');

  const beforePosted = await fetchBatch(postedId);
  const ledgerBefore = await ledgerRowsForOperation(postedId);
  const voidPosted = await postBatch(
    jsonPost('http://localhost/api/manufacturing/batch', {
      action: 'void',
      operation_id: postedId,
    })
  );
  await assertStatus(voidPosted, 403, 'deli void posted');
  assert.deepEqual(await fetchBatch(postedId), beforePosted);
  assert.deepEqual(await ledgerRowsForOperation(postedId), ledgerBefore);
});

test('ADMIN and STORE_MANAGER posting still works on both routes', async (t) => {
  if (skipWithoutDatabase(t)) return;
  const seeded = await seedFifoBatch(`admin-mgr-${Date.now()}`);
  const adminId = await createStaffUser({ role: 'ADMIN' });
  const managerId = await createStaffUser({ role: 'STORE_MANAGER' });
  const adminLegacyOpId = randomUUID();
  const adminBatchOpId = randomUUID();
  const managerLegacyOpId = randomUUID();
  const managerBatchOpId = randomUUID();
  const operationIds = [
    adminLegacyOpId,
    adminBatchOpId,
    managerLegacyOpId,
    managerBatchOpId,
  ];
  const referenceIds = operationIds.map((id) => manufacturingBatchReferenceId(id));
  t.after(() => teardownSeeded(seeded, operationIds, referenceIds));

  for (const [role, staffId, legacyOpId, batchOpId] of [
    ['ADMIN', adminId, adminLegacyOpId, adminBatchOpId],
    ['STORE_MANAGER', managerId, managerLegacyOpId, managerBatchOpId],
  ] as const) {
    await prepareConfirmedBatch(staffId, seeded.recipe.id, batchOpId);
    await reloadRouteHandlers();
    signInStaff(staffId);

    const legacyPost = await postManufacturing(
      jsonPost('http://localhost/api/manufacturing', {
        operation_id: legacyOpId,
        recipe_id: seeded.recipe.id,
        batch_output: 2,
      })
    );
    await assertSuccess(legacyPost, `${role} legacy post`);

    const batchPost = await postBatch(
      jsonPost('http://localhost/api/manufacturing/batch', {
        action: 'post',
        operation_id: batchOpId,
      })
    );
    await assertSuccess(batchPost, `${role} batch post`);
  }
});

test('manufacturing routes return 401 without session, for deactivated staff, or credential mismatch', async (t) => {
  if (skipWithoutDatabase(t)) return;
  const seeded = await seedFifoBatch(`auth401-${Date.now()}`);
  const activeId = await createStaffUser({ role: 'DELI_CHEF' });
  const deactivatedId = await createStaffUser({
    role: 'DELI_CHEF',
    deactivatedAt: new Date(),
  });
  const mismatchId = await createStaffUser({
    role: 'DELI_CHEF',
    credentialVersion: 2,
  });
  const opId = randomUUID();
  t.after(() => teardownSeeded(seeded, [opId], []));

  const bodies = {
    legacy: {
      operation_id: opId,
      recipe_id: seeded.recipe.id,
      batch_output: 2,
    },
    batchPost: { action: 'post' as const, operation_id: opId },
  };

  await reloadRouteHandlers();
  authStub.clearAuthSession();
  const noSessionLegacy = await postManufacturing(
    jsonPost('http://localhost/api/manufacturing', bodies.legacy)
  );
  await assertStatus(noSessionLegacy, 401, 'no session legacy');
  const noSessionBatch = await postBatch(
    jsonPost('http://localhost/api/manufacturing/batch', bodies.batchPost)
  );
  await assertStatus(noSessionBatch, 401, 'no session batch');

  signInStaff(deactivatedId);
  await reloadRouteHandlers();
  const deactivatedLegacy = await postManufacturing(
    jsonPost('http://localhost/api/manufacturing', bodies.legacy)
  );
  await assertStatus(deactivatedLegacy, 401, 'deactivated legacy');
  const deactivatedBatch = await postBatch(
    jsonPost('http://localhost/api/manufacturing/batch', bodies.batchPost)
  );
  await assertStatus(deactivatedBatch, 401, 'deactivated batch');

  signInStaff(mismatchId, 0);
  await reloadRouteHandlers();
  const mismatchLegacy = await postManufacturing(
    jsonPost('http://localhost/api/manufacturing', bodies.legacy)
  );
  await assertStatus(mismatchLegacy, 401, 'credential mismatch legacy');
  const mismatchBatch = await postBatch(
    jsonPost('http://localhost/api/manufacturing/batch', bodies.batchPost)
  );
  await assertStatus(mismatchBatch, 401, 'credential mismatch batch');

  signInStaff(activeId);
  await reloadRouteHandlers();
  const controlOpId = randomUUID();
  const signedInLegacy = await postManufacturing(
    jsonPost('http://localhost/api/manufacturing', {
      operation_id: controlOpId,
      recipe_id: seeded.recipe.id,
      batch_output: 2,
    })
  );
  await assertSuccess(signedInLegacy, 'signed-in control legacy');
  t.after(async () => {
    await prisma.manufacturingOperation.deleteMany({ where: { id: controlOpId } });
    await prisma.inventoryTransaction.deleteMany({
      where: { referenceId: manufacturingBatchReferenceId(controlOpId) },
    });
  });
});