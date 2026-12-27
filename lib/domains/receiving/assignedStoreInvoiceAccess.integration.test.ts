import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { Prisma } from '@prisma/client';
import { setManagerStaffTestAuth } from '@/lib/auth/managerStaffTestAuth';
import type { AuthSessionUser } from '@/lib/auth/staffSnapshot';
import { prisma } from '@/lib/db/prisma';
import {
  getAdminInvoiceDetail,
  listAdminInvoices,
} from '@/lib/domains/receiving/adminInvoiceRead';
import { getDefaultStoreId } from '@/lib/domains/stores/activeStore';
import {
  canRunDbIntegrationTests,
  isFreshloopCiTestDatabase,
} from '@/lib/testing/databaseTestGuard';

function sessionUser(user: {
  id: string;
  name: string;
  email: string;
  role: AuthSessionUser['role'];
}): AuthSessionUser {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    position: 'Staff',
    hourlyRate: null,
  };
}

test('assigned store inventory manager invoice list and detail access', async (t) => {
  if (!canRunDbIntegrationTests() || !isFreshloopCiTestDatabase(process.env.DATABASE_URL)) {
    t.skip('freshloop_ci only');
    return;
  }

  const tag = `asa-${Date.now()}-${randomUUID().slice(0, 6)}`;
  const extraStoreIds: string[] = [];
  const extraUserIds: string[] = [];
  const supplierIds: string[] = [];
  const documentIds: string[] = [];
  const deliveryIds: string[] = [];
  const productIds: string[] = [];

  t.after(async () => {
    setManagerStaffTestAuth(null);
    if (deliveryIds.length) {
      await prisma.receivingDelivery.deleteMany({ where: { id: { in: deliveryIds } } });
    }
    if (documentIds.length) {
      await prisma.supplierInvoiceLine.deleteMany({ where: { documentId: { in: documentIds } } });
      await prisma.supplierInvoiceDocument.deleteMany({ where: { id: { in: documentIds } } });
    }
    if (productIds.length) {
      await prisma.product.deleteMany({ where: { id: { in: productIds } } });
    }
    if (supplierIds.length) {
      await prisma.supplier.deleteMany({ where: { id: { in: supplierIds } } });
    }
    if (extraUserIds.length) {
      await prisma.user.deleteMany({ where: { id: { in: extraUserIds } } });
    }
    if (extraStoreIds.length) {
      await prisma.store.deleteMany({ where: { id: { in: extraStoreIds } } });
    }
  });

  let stores = await prisma.store.findMany({ orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
  if (stores.length < 2) {
    const created = await prisma.store.create({
      data: { slug: `${tag}-b`, name: `Temp B ${tag}` },
    });
    extraStoreIds.push(created.id);
    stores = await prisma.store.findMany({ orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
  }
  const storeA = stores[0]!;
  const storeB = stores[1]!;
  const defaultStoreId = (await getDefaultStoreId(prisma)) ?? storeA.id;
  const nonDefaultStoreId = defaultStoreId === storeA.id ? storeB.id : storeA.id;

  const pinnedIm = await prisma.user.create({
    data: {
      name: `Pinned IM ${tag}`,
      email: `im-a-${tag}@asa.test`,
      position: 'Inventory manager',
      role: 'INVENTORY_MANAGER',
      storeId: storeA.id,
    },
  });
  const centralIm = await prisma.user.create({
    data: {
      name: `Central IM ${tag}`,
      email: `im-all-${tag}@asa.test`,
      position: 'Inventory manager',
      role: 'INVENTORY_MANAGER',
      storeId: null,
    },
  });
  const admin = await prisma.user.create({
    data: {
      name: `Admin ${tag}`,
      email: `admin-${tag}@asa.test`,
      position: 'Admin',
      role: 'ADMIN',
      storeId: null,
    },
  });
  const storeManagerA = await prisma.user.create({
    data: {
      name: `SM A ${tag}`,
      email: `sm-a-${tag}@asa.test`,
      position: 'Store manager',
      role: 'STORE_MANAGER',
      storeId: storeA.id,
    },
  });
  const imDefaultStore = await prisma.user.create({
    data: {
      name: `IM default ${tag}`,
      email: `im-def-${tag}@asa.test`,
      position: 'Inventory manager',
      role: 'INVENTORY_MANAGER',
      storeId: defaultStoreId,
    },
  });
  const imNonDefaultStore = await prisma.user.create({
    data: {
      name: `IM other ${tag}`,
      email: `im-oth-${tag}@asa.test`,
      position: 'Inventory manager',
      role: 'INVENTORY_MANAGER',
      storeId: nonDefaultStoreId,
    },
  });
  extraUserIds.push(
    pinnedIm.id,
    centralIm.id,
    admin.id,
    storeManagerA.id,
    imDefaultStore.id,
    imNonDefaultStore.id
  );

  const supplier = await prisma.supplier.create({ data: { name: `ASA vendor ${tag}` } });
  supplierIds.push(supplier.id);

  const deliveryProduct = await prisma.product.create({
    data: {
      name: `ASA product ${tag}`,
      department: 'PRODUCE',
      catalogActive: true,
    },
  });
  productIds.push(deliveryProduct.id);

  const invoiceDateKey = '2026-12-10';

  async function createDocument(input: {
    suffix: string;
    storeId: string | null;
    withLine?: boolean;
    deliveryStoreId?: string | null;
  }) {
    const invoiceNumber = `${input.suffix}-${tag}`;
    const data: Prisma.SupplierInvoiceDocumentCreateInput = {
      supplier: { connect: { id: supplier.id } },
      invoiceKey: invoiceNumber,
      invoiceKeyCompact: invoiceNumber.replace(/\s+/g, ''),
      invoiceNumber,
      invoiceDate: invoiceDateKey,
      invoiceDateKey,
      ...(input.storeId ? { store: { connect: { id: input.storeId } } } : {}),
    };
    if (input.withLine) {
      data.lines = { create: [{ printedKey: `line-${input.suffix}`, occurrence: 1, ordinal: 0 }] };
    }
    const doc = await prisma.supplierInvoiceDocument.create({
      data,
      include: { lines: true },
    });
    documentIds.push(doc.id);
    if (input.storeId === null) {
      await prisma.$executeRaw(
        Prisma.sql`UPDATE supplier_invoice_documents SET store_id = NULL WHERE id = ${doc.id}`
      );
    }
    if (input.withLine && input.deliveryStoreId) {
      const lineId = doc.lines[0]!.id;
      await prisma.receivingDelivery.create({
        data: {
          id: lineId,
          payloadHash: `${tag}-${input.suffix}`,
          itemName: deliveryProduct.name,
          productId: deliveryProduct.id,
          casesReceived: 1,
          caseCost: 10,
          packSize: 12,
          splitFactor: 1,
          unitsAdded: 12,
          productName: deliveryProduct.name,
          storeId: input.deliveryStoreId,
        },
      });
      deliveryIds.push(lineId);
    }
    return doc;
  }

  async function createMultiStoreDocument(suffix: string) {
    const invoiceNumber = `MULTI-${suffix}-${tag}`;
    const doc = await prisma.supplierInvoiceDocument.create({
      data: {
        supplierId: supplier.id,
        invoiceKey: invoiceNumber,
        invoiceKeyCompact: invoiceNumber,
        invoiceNumber,
        invoiceDate: invoiceDateKey,
        invoiceDateKey,
        lines: {
          create: [
            { printedKey: `line-a-${suffix}`, occurrence: 1, ordinal: 0 },
            { printedKey: `line-b-${suffix}`, occurrence: 1, ordinal: 1 },
          ],
        },
      },
      include: { lines: true },
    });
    documentIds.push(doc.id);
    await prisma.$executeRaw(
      Prisma.sql`UPDATE supplier_invoice_documents SET store_id = NULL WHERE id = ${doc.id}`
    );
    for (const [index, line] of doc.lines.entries()) {
      const storeId = index === 0 ? storeA.id : storeB.id;
      await prisma.receivingDelivery.create({
        data: {
          id: line.id,
          payloadHash: `${tag}-${suffix}-${index}`,
          itemName: deliveryProduct.name,
          productId: deliveryProduct.id,
          casesReceived: 1,
          caseCost: 10,
          packSize: 12,
          splitFactor: 1,
          unitsAdded: 12,
          productName: deliveryProduct.name,
          storeId,
        },
      });
      deliveryIds.push(line.id);
    }
    return doc;
  }

  const docStoreANoLines = await createDocument({
    suffix: 'A-NOLINES',
    storeId: storeA.id,
  });
  const docStoreBNoLines = await createDocument({
    suffix: 'B-NOLINES',
    storeId: storeB.id,
  });
  const docStoreBDeliveryA = await createDocument({
    suffix: 'B-DEL-A',
    storeId: storeB.id,
    withLine: true,
    deliveryStoreId: storeA.id,
  });
  const docStoreADeliveryB = await createDocument({
    suffix: 'A-DEL-B',
    storeId: storeA.id,
    withLine: true,
    deliveryStoreId: storeB.id,
  });
  const docNullDeliveryA = await createDocument({
    suffix: 'NULL-DEL-A',
    storeId: null,
    withLine: true,
    deliveryStoreId: storeA.id,
  });
  const docNullDeliveryB = await createDocument({
    suffix: 'NULL-DEL-B',
    storeId: null,
    withLine: true,
    deliveryStoreId: storeB.id,
  });
  const docNullNoDelivery = await createDocument({
    suffix: 'NULL-NODEL',
    storeId: null,
  });
  const docNullMultiDelivery = await createMultiStoreDocument('X');

  async function listIdsForSupplier() {
    const result = await listAdminInvoices({ supplierId: supplier.id });
    assert.equal(result.ok, true);
    if (!result.ok) return new Set<string>();
    return new Set(result.invoices.map((row) => row.id));
  }

  async function detailShows(id: string) {
    const result = await getAdminInvoiceDetail(id);
    assert.equal(result.ok, true);
    return result.ok && result.invoice !== null;
  }

  const pinnedActor = sessionUser({
    id: pinnedIm.id,
    name: pinnedIm.name,
    email: pinnedIm.email,
    role: 'INVENTORY_MANAGER',
  });
  setManagerStaffTestAuth(async () => pinnedActor);

  const pinnedList = await listIdsForSupplier();
  assert.equal(pinnedList.has(docStoreANoLines.id), true);
  assert.equal(pinnedList.has(docStoreBNoLines.id), false);
  assert.equal(pinnedList.has(docStoreBDeliveryA.id), false);
  assert.equal(pinnedList.has(docStoreADeliveryB.id), true);
  assert.equal(pinnedList.has(docNullDeliveryA.id), true);
  assert.equal(pinnedList.has(docNullDeliveryB.id), false);

  assert.equal(await detailShows(docStoreANoLines.id), true);
  assert.equal(await detailShows(docStoreBNoLines.id), false);
  assert.equal(await detailShows(docStoreBDeliveryA.id), false);
  assert.equal(await detailShows(docStoreADeliveryB.id), true);
  assert.equal(await detailShows(docNullDeliveryA.id), true);
  assert.equal(await detailShows(docNullDeliveryB.id), false);

  const defaultActor = sessionUser({
    id: imDefaultStore.id,
    name: imDefaultStore.name,
    email: imDefaultStore.email,
    role: 'INVENTORY_MANAGER',
  });
  setManagerStaffTestAuth(async () => defaultActor);
  const defaultList = await listIdsForSupplier();
  assert.equal(defaultList.has(docNullNoDelivery.id), true);
  assert.equal(defaultList.has(docNullMultiDelivery.id), true);
  assert.equal(await detailShows(docNullNoDelivery.id), true);
  assert.equal(await detailShows(docNullMultiDelivery.id), true);

  const otherActor = sessionUser({
    id: imNonDefaultStore.id,
    name: imNonDefaultStore.name,
    email: imNonDefaultStore.email,
    role: 'INVENTORY_MANAGER',
  });
  setManagerStaffTestAuth(async () => otherActor);
  const otherList = await listIdsForSupplier();
  assert.equal(otherList.has(docNullNoDelivery.id), false);
  assert.equal(otherList.has(docNullMultiDelivery.id), false);

  const missingId = `c${'0'.repeat(24)}`;
  assert.equal(await detailShows(missingId), false);

  const centralActor = sessionUser({
    id: centralIm.id,
    name: centralIm.name,
    email: centralIm.email,
    role: 'INVENTORY_MANAGER',
  });
  setManagerStaffTestAuth(async () => centralActor);
  const centralList = await listIdsForSupplier();
  assert.equal(centralList.has(docStoreANoLines.id), true);
  assert.equal(centralList.has(docStoreBNoLines.id), true);

  const adminActor = sessionUser({
    id: admin.id,
    name: admin.name,
    email: admin.email,
    role: 'ADMIN',
  });
  setManagerStaffTestAuth(async () => adminActor);
  assert.equal(await detailShows(docNullDeliveryA.id), true);

  const smActor = sessionUser({
    id: storeManagerA.id,
    name: storeManagerA.name,
    email: storeManagerA.email,
    role: 'STORE_MANAGER',
  });
  setManagerStaffTestAuth(async () => smActor);
  assert.equal(await detailShows(docNullDeliveryA.id), true);
});