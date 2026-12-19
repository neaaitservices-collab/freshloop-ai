import assert from 'node:assert/strict';
import test from 'node:test';
import { Department, PosConnectionStatus, PosProvider } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import type { PosAdapter } from '@/lib/domains/pos/adapter';
import { bulkCreatePosCatalogForStore } from '@/lib/domains/pos/catalogBulkCreate';
import { saveSquareTokens } from '@/lib/domains/pos/connections';
import { DEPARTMENT_REF_IDS } from '@/lib/domains/catalog/departmentRef';
import {
  canRunDbIntegrationTests,
  connectIntegrationDbOrSkip,
  isFreshloopCiTestDatabase,
} from '@/lib/testing/databaseTestGuard';

const hasDb =
  isFreshloopCiTestDatabase(process.env.DATABASE_URL) && canRunDbIntegrationTests();

async function setupSquareStore(stamp: string) {
  const prevKey = process.env.POS_TOKEN_ENCRYPTION_KEY;
  if (!prevKey?.trim()) {
    process.env.POS_TOKEN_ENCRYPTION_KEY = 'test-pos-key-for-round-trip-32b!!';
  }
  const store = await prisma.store.create({ data: { slug: stamp, name: `bulk ${stamp}` } });
  await prisma.posConnection.create({
    data: {
      storeId: store.id,
      provider: PosProvider.SQUARE,
      status: PosConnectionStatus.DISCONNECTED,
    },
  });
  await saveSquareTokens({
    storeId: store.id,
    accessToken: 'fake-access',
    refreshToken: null,
    expiresAt: null,
    merchantId: `m-${stamp}`,
  });
  return { store, restoreKey: prevKey };
}

test('import_all creates linked products with departments and prices', { skip: !hasDb }, async (t) => {
  let connected = true;
  await connectIntegrationDbOrSkip(() => prisma.$connect(), (message) => {
    connected = false;
    t.skip(message);
  });
  if (!connected) return;

  const catalogActive = await prisma.product.count({
    where: { catalogActive: true, mergedIntoId: null },
  });
  if (catalogActive > 0) {
    t.skip('import_all requires an empty active catalog on freshloop_ci.');
    return;
  }

  const stamp = `bulk-import-${Date.now()}`;
  const { store, restoreKey } = await setupSquareStore(stamp);
  const extMapped = `ext-map-${stamp}`;
  const extFallback = `ext-fb-${stamp}`;
  const adapter: PosAdapter = {
    provider: 'SQUARE',
    async listCatalogItems() {
      return [
        {
          externalItemId: extMapped,
          name: 'Local Apples',
          sku: `SKU-${stamp}`,
          barcode: `BC-${stamp}`,
          retailPrice: 4.5,
          categoryName: 'Produce',
        },
        {
          externalItemId: extFallback,
          name: `Mystery item ${stamp}`,
          sku: null,
          barcode: null,
          categoryName: 'Gift Cards',
        },
      ];
    },
    async fetchSales() {
      return [];
    },
    async refreshAccessToken() {
      return { accessToken: 'fake', refreshToken: null, expiresAt: null };
    },
    async revokeConnection() {},
  };

  t.after(async () => {
    const connection = await prisma.posConnection.findFirst({
      where: { storeId: store.id, provider: PosProvider.SQUARE },
    });
    if (connection) {
      await prisma.posItemMatch.deleteMany({ where: { connectionId: connection.id } });
      await prisma.posSaleImport.deleteMany({ where: { connectionId: connection.id } });
      await prisma.posConnection.delete({ where: { id: connection.id } });
    }
    await prisma.product.deleteMany({ where: { name: { contains: stamp } } });
    await prisma.store.delete({ where: { id: store.id } });
    if (restoreKey === undefined) delete process.env.POS_TOKEN_ENCRYPTION_KEY;
    else process.env.POS_TOKEN_ENCRYPTION_KEY = restoreKey;
  });

  const dry = await bulkCreatePosCatalogForStore({
    storeId: store.id,
    staffId: 'bulk-staff',
    mode: 'import_all',
    dryRun: true,
    adapterOverride: adapter,
  });
  assert.equal(dry.created, 2);
  assert.equal(await prisma.product.count({ where: { name: { contains: stamp } } }), 0);

  const result = await bulkCreatePosCatalogForStore({
    storeId: store.id,
    staffId: 'bulk-staff',
    mode: 'import_all',
    adapterOverride: adapter,
  });
  assert.equal(result.created, 2);
  const mapped = await prisma.product.findFirst({ where: { barcode: `BC-${stamp}` } });
  assert.ok(mapped);
  assert.equal(mapped?.department, Department.PRODUCE);
  assert.equal(mapped?.departmentId, DEPARTMENT_REF_IDS.PRODUCE);
  assert.equal(mapped?.retailPrice, 4.5);
  assert.equal(mapped?.regularRetailPrice, 4.5);
  const fallback = await prisma.product.findFirst({ where: { name: `Mystery item ${stamp}` } });
  assert.equal(fallback?.department, Department.UNCATEGORIZED);
  assert.equal(fallback?.departmentId, DEPARTMENT_REF_IDS.UNCATEGORIZED);

  const second = await bulkCreatePosCatalogForStore({
    storeId: store.id,
    staffId: 'bulk-staff',
    mode: 'create_unmatched',
    adapterOverride: adapter,
  });
  assert.equal(second.created, 0);
});

test('import_all rejects non-empty catalog and create_unmatched skips suggested', { skip: !hasDb }, async (t) => {
  let connected = true;
  await connectIntegrationDbOrSkip(() => prisma.$connect(), (message) => {
    connected = false;
    t.skip(message);
  });
  if (!connected) return;

  const stamp = `bulk-unmatched-${Date.now()}`;
  const { store, restoreKey } = await setupSquareStore(stamp);
  const existing = await prisma.product.create({
    data: {
      name: `Organic Gala Apples ${stamp}`,
      department: Department.PRODUCE,
      retailPrice: 2,
      catalogActive: true,
    },
  });

  const extSuggest = `ext-sug-${stamp}`;
  const extCreate = `ext-new-${stamp}`;
  const adapter: PosAdapter = {
    provider: 'SQUARE',
    async listCatalogItems() {
      return [
        {
          externalItemId: extSuggest,
          name: `Gala Apples Organic ${stamp}`,
          sku: null,
          barcode: null,
          categoryName: 'Produce',
        },
        {
          externalItemId: extCreate,
          name: `XyzzyUnmatched${stamp}`,
          sku: null,
          barcode: null,
          categoryName: null,
        },
      ];
    },
    async fetchSales() {
      return [];
    },
    async refreshAccessToken() {
      return { accessToken: 'fake', refreshToken: null, expiresAt: null };
    },
    async revokeConnection() {},
  };

  const connection = await prisma.posConnection.findFirstOrThrow({
    where: { storeId: store.id, provider: PosProvider.SQUARE },
  });
  await prisma.posItemMatch.create({
    data: {
      connectionId: connection.id,
      externalItemId: extSuggest,
      externalName: `Gala Apples Organic ${stamp}`,
      externalSku: null,
      productId: null,
    },
  });
  await prisma.posItemMatch.create({
    data: {
      connectionId: connection.id,
      externalItemId: extCreate,
      externalName: `XyzzyUnmatched${stamp}`,
      externalSku: null,
      productId: null,
    },
  });

  t.after(async () => {
    await prisma.posItemMatch.deleteMany({ where: { connectionId: connection.id } });
    await prisma.posSaleImport.deleteMany({ where: { connectionId: connection.id } });
    await prisma.posConnection.delete({ where: { id: connection.id } });
    await prisma.product.deleteMany({ where: { id: existing.id } });
    await prisma.product.deleteMany({ where: { name: { contains: stamp } } });
    await prisma.store.delete({ where: { id: store.id } });
    if (restoreKey === undefined) delete process.env.POS_TOKEN_ENCRYPTION_KEY;
    else process.env.POS_TOKEN_ENCRYPTION_KEY = restoreKey;
  });

  await assert.rejects(
    async () => {
      await bulkCreatePosCatalogForStore({
        storeId: store.id,
        staffId: 'bulk-staff',
        mode: 'import_all',
        adapterOverride: adapter,
      });
    },
    (err: unknown) => err instanceof Error && /not empty/i.test(err.message)
  );

  const customFallback = Department.GROCERY;
  const result = await bulkCreatePosCatalogForStore({
    storeId: store.id,
    staffId: 'bulk-staff',
    mode: 'create_unmatched',
    fallbackDepartment: customFallback,
    adapterOverride: adapter,
  });
  assert.equal(result.created, 1);
  assert.equal(result.skippedSuggested, 1);
  const created = await prisma.product.findFirst({ where: { name: `XyzzyUnmatched${stamp}` } });
  assert.equal(created?.department, customFallback);
  const stillUnmatched = await prisma.posItemMatch.findFirst({
    where: { connectionId: connection.id, externalItemId: extSuggest },
  });
  assert.equal(stillUnmatched?.productId, null);
});

test('reserved barcode creates product without barcode and records conflict', { skip: !hasDb }, async (t) => {
  let connected = true;
  await connectIntegrationDbOrSkip(() => prisma.$connect(), (message) => {
    connected = false;
    t.skip(message);
  });
  if (!connected) return;

  const stamp = `bulk-barcode-${Date.now()}`;
  const { store, restoreKey } = await setupSquareStore(stamp);
  const barcode = `RACE-${stamp}`;
  await prisma.product.create({
    data: {
      name: `Existing barcode ${stamp}`,
      department: Department.GROCERY,
      barcode,
      catalogActive: false,
    },
  });
  const ext = `ext-race-${stamp}`;
  const adapter: PosAdapter = {
    provider: 'SQUARE',
    async listCatalogItems() {
      return [
        {
          externalItemId: ext,
          name: `Race item ${stamp}`,
          sku: null,
          barcode,
          categoryName: 'Grocery',
        },
      ];
    },
    async fetchSales() {
      return [];
    },
    async refreshAccessToken() {
      return { accessToken: 'fake', refreshToken: null, expiresAt: null };
    },
    async revokeConnection() {},
  };

  const connection = await prisma.posConnection.findFirstOrThrow({
    where: { storeId: store.id, provider: PosProvider.SQUARE },
  });
  await prisma.posItemMatch.create({
    data: {
      connectionId: connection.id,
      externalItemId: ext,
      externalName: `Race item ${stamp}`,
      externalSku: null,
      productId: null,
    },
  });

  t.after(async () => {
    await prisma.posItemMatch.deleteMany({ where: { connectionId: connection.id } });
    await prisma.posConnection.delete({ where: { id: connection.id } });
    await prisma.product.deleteMany({ where: { name: { contains: stamp } } });
    await prisma.store.delete({ where: { id: store.id } });
    if (restoreKey === undefined) delete process.env.POS_TOKEN_ENCRYPTION_KEY;
    else process.env.POS_TOKEN_ENCRYPTION_KEY = restoreKey;
  });

  const result = await bulkCreatePosCatalogForStore({
    storeId: store.id,
    staffId: 'bulk-staff',
    mode: 'create_unmatched',
    adapterOverride: adapter,
  });
  assert.equal(result.created, 1);
  assert.ok(result.barcodeConflicts.length >= 1);
  const created = await prisma.product.findFirst({ where: { name: `Race item ${stamp}` } });
  assert.equal(created?.barcode, null);
});