import assert from 'node:assert/strict';
import test from 'node:test';
import { NextRequest } from 'next/server';
import { setManagerStaffTestAuth } from '@/lib/auth/managerStaffTestAuth';
import { setReceivingStaffTestAuth } from '@/lib/auth/receivingStaffTestAuth';
import type { AuthSessionUser } from '@/lib/auth/staffSnapshot';
import { prisma } from '@/lib/db/prisma';
import { ABOVE_PRICE_LIST_NOTE } from '@/lib/domains/suppliers/abovePriceList';
import { PRICE_LIST_NEEDS_REVIEW_UNIT, PRICE_LIST_TEMPLATE_CSV } from '@/lib/domains/suppliers/priceListParse';
import { getDefaultStoreId } from '@/lib/domains/stores/activeStore';
import { canRunDbIntegrationTests } from '@/lib/testing/databaseTestGuard';
import { GET as getPriceLists, POST as uploadPriceList } from '@/app/api/admin/suppliers/[id]/price-lists/route';
import { POST as checkInvoice } from '@/app/api/admin/suppliers/[id]/price-lists/check-invoice/route';

const hasDb = canRunDbIntegrationTests();

function user(role: AuthSessionUser['role'], id: string): AuthSessionUser {
  return {
    id,
    name: role,
    email: `${id}@example.com`,
    role,
    position: 'Staff',
    hourlyRate: null,
  };
}

test('price list upload activates and flags above-list invoice cost', { skip: !hasDb }, async (t) => {
  try {
    await prisma.$connect();
    await prisma.supplierPriceList.count();
  } catch {
    t.skip('Database unreachable or price list migration not applied.');
    return;
  }

  const stamp = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const managerId = `mgr-pl-${stamp}`;
  const store = await prisma.store.create({
    data: { slug: `pl-store-${stamp}`, name: `Price list test store ${stamp}` },
  });
  const supplier = await prisma.supplier.create({ data: { name: `PL supplier ${stamp}` } });
  const product = await prisma.product.create({
    data: {
      name: `PL product ${stamp}`,
      department: 'PRODUCE',
      unitType: 'UNIT',
      standardCost: 1,
      retailPrice: 3,
      catalogActive: true,
      barcode: `BC-${stamp}`,
    },
  });

  t.after(async () => {
    setManagerStaffTestAuth(null);
    setReceivingStaffTestAuth(null);
    await prisma.supplierActivity.deleteMany({ where: { supplierId: supplier.id } }).catch(() => undefined);
    await prisma.supplierPriceListLine.deleteMany({ where: { list: { supplierId: supplier.id } } }).catch(() => undefined);
    await prisma.supplierPriceList.deleteMany({ where: { supplierId: supplier.id } }).catch(() => undefined);
    await prisma.product.delete({ where: { id: product.id } }).catch(() => undefined);
    await prisma.supplier.delete({ where: { id: supplier.id } }).catch(() => undefined);
    await prisma.store.delete({ where: { id: store.id } }).catch(() => undefined);
  });

  setManagerStaffTestAuth(async () => user('INVENTORY_MANAGER', managerId));
  const csv = `Supplier SKU,Product name,Pack,Unit cost,Unit\nBC-${stamp},${product.name},case,2.00,units\n`;
  const uploadRes = await uploadPriceList(
    new NextRequest(`http://localhost/api/admin/suppliers/${supplier.id}/price-lists`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'upload', fileName: 'list.csv', csvText: csv }),
    }),
    { params: Promise.resolve({ id: supplier.id }) }
  );
  const uploaded = (await uploadRes.json()) as { success?: boolean; list?: { id: string; lines: Array<{ productId: string | null }> } };
  assert.equal(uploadRes.status, 200);
  assert.equal(uploaded.success, true);
  assert.equal(uploaded.list?.lines[0]?.productId, product.id);

  const activateRes = await uploadPriceList(
    new NextRequest(`http://localhost/api/admin/suppliers/${supplier.id}/price-lists`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'activate', listId: uploaded.list?.id }),
    }),
    { params: Promise.resolve({ id: supplier.id }) }
  );
  assert.equal(activateRes.status, 200);

  const superseded = await prisma.supplierPriceList.count({
    where: { supplierId: supplier.id, status: 'SUPERSEDED' },
  });
  assert.equal(superseded, 0);

  setReceivingStaffTestAuth(async () => user('RECEIVING_CLERK', `clerk-${stamp}`));
  const checkRes = await checkInvoice(
    new NextRequest(`http://localhost/api/admin/suppliers/${supplier.id}/price-lists/check-invoice`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        lines: [{ productId: product.id, quantity: 10, invoiceUnitCost: 2.2 }],
      }),
    }),
    { params: Promise.resolve({ id: supplier.id }) }
  );
  const check = (await checkRes.json()) as {
    alerts?: Array<{ overcharge: number }>;
  };
  assert.equal(checkRes.status, 200);
  assert.equal(check.alerts?.[0]?.overcharge, 2);

  assert.ok(PRICE_LIST_TEMPLATE_CSV.includes('Supplier SKU'));
  assert.equal(ABOVE_PRICE_LIST_NOTE, 'Above price list');
});

test('flagged price list lines block activation until edited', { skip: !hasDb }, async (t) => {
  try {
    await prisma.$connect();
    await prisma.supplierPriceList.count();
  } catch {
    t.skip('Database unreachable or price list migration not applied.');
    return;
  }
  const stamp = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const managerId = `mgr-review-${stamp}`;
  const store = await prisma.store.create({
    data: { slug: `pl-review-${stamp}`, name: `Review block store ${stamp}` },
  });
  const supplier = await prisma.supplier.create({ data: { name: `Review supplier ${stamp}` } });
  const defaultStoreId = await getDefaultStoreId(prisma);
  assert.ok(defaultStoreId);
  const list = await prisma.supplierPriceList.create({
    data: {
      storeId: defaultStoreId,
      supplierId: supplier.id,
      effectiveFrom: new Date(),
      uploadedBy: managerId,
      status: 'DRAFT',
      sourceFileName: 'review.pdf',
      lines: {
        create: {
          rawName: 'Needs eyes',
          unitCost: 0,
          unit: PRICE_LIST_NEEDS_REVIEW_UNIT,
        },
      },
    },
  });

  t.after(async () => {
    setManagerStaffTestAuth(null);
    await prisma.supplierPriceListLine.deleteMany({ where: { listId: list.id } }).catch(() => undefined);
    await prisma.supplierPriceList.delete({ where: { id: list.id } }).catch(() => undefined);
    await prisma.supplier.delete({ where: { id: supplier.id } }).catch(() => undefined);
    await prisma.store.delete({ where: { id: store.id } }).catch(() => undefined);
  });

  setManagerStaffTestAuth(async () => user('INVENTORY_MANAGER', managerId));
  const line = await prisma.supplierPriceListLine.findFirstOrThrow({ where: { listId: list.id } });
  const blocked = await uploadPriceList(
    new NextRequest(`http://localhost/api/admin/suppliers/${supplier.id}/price-lists`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'activate', listId: list.id, fileName: 'review.pdf' }),
    }),
    { params: Promise.resolve({ id: supplier.id }) }
  );
  assert.equal(blocked.status, 400);

  const fixed = await uploadPriceList(
    new NextRequest(`http://localhost/api/admin/suppliers/${supplier.id}/price-lists`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'activate',
        listId: list.id,
        fileName: 'review.pdf',
        lineEdits: [
          {
            lineId: line.id,
            rawName: 'Fixed name',
            unitCost: 3.25,
            unit: 'units',
          },
        ],
      }),
    }),
    { params: Promise.resolve({ id: supplier.id }) }
  );
  assert.equal(fixed.status, 200);

  const excludeList = await prisma.supplierPriceList.create({
    data: {
      storeId: defaultStoreId,
      supplierId: supplier.id,
      effectiveFrom: new Date(),
      uploadedBy: managerId,
      status: 'DRAFT',
      sourceFileName: 'exclude.pdf',
      lines: {
        create: [
          {
            rawName: 'Good line',
            unitCost: 2,
            unit: 'units',
          },
          {
            rawName: 'Flagged',
            unitCost: 0,
            unit: PRICE_LIST_NEEDS_REVIEW_UNIT,
          },
        ],
      },
    },
    include: { lines: true },
  });
  const flagged = excludeList.lines.find((row) => row.unit === PRICE_LIST_NEEDS_REVIEW_UNIT);
  assert.ok(flagged);
  const excludedActivate = await uploadPriceList(
    new NextRequest(`http://localhost/api/admin/suppliers/${supplier.id}/price-lists`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'activate',
        listId: excludeList.id,
        fileName: 'exclude.pdf',
        excludedLineIds: [flagged.id],
      }),
    }),
    { params: Promise.resolve({ id: supplier.id }) }
  );
  assert.equal(excludedActivate.status, 200);

  t.after(async () => {
    await prisma.supplierPriceListLine.deleteMany({ where: { listId: excludeList.id } }).catch(() => undefined);
    await prisma.supplierPriceList.delete({ where: { id: excludeList.id } }).catch(() => undefined);
  });
});

test('draft delete, GET listId reopen, and multi-file upload merge', { skip: !hasDb }, async (t) => {
  try {
    await prisma.$connect();
    await prisma.supplierPriceList.count();
  } catch {
    t.skip('Database unreachable or price list migration not applied.');
    return;
  }
  const stamp = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const managerId = `mgr-multi-${stamp}`;
  const store = await prisma.store.create({
    data: { slug: `pl-multi-${stamp}`, name: `Multi upload store ${stamp}` },
  });
  const supplier = await prisma.supplier.create({ data: { name: `Multi supplier ${stamp}` } });
  t.after(async () => {
    setManagerStaffTestAuth(null);
    await prisma.supplierPriceListLine.deleteMany({ where: { list: { supplierId: supplier.id } } }).catch(() => undefined);
    await prisma.supplierPriceList.deleteMany({ where: { supplierId: supplier.id } }).catch(() => undefined);
    await prisma.supplier.delete({ where: { id: supplier.id } }).catch(() => undefined);
    await prisma.store.delete({ where: { id: store.id } }).catch(() => undefined);
  });
  setManagerStaffTestAuth(async () => user('INVENTORY_MANAGER', managerId));
  const csvA = `Supplier SKU,Product name,Pack,Unit cost,Unit\nA1,Alpha,1,1.00,units\n`;
  const csvB = `Supplier SKU,Product name,Pack,Unit cost,Unit\nB1,Beta,1,2.00,units\n`;
  const uploadRes = await uploadPriceList(
    new NextRequest(`http://localhost/api/admin/suppliers/${supplier.id}/price-lists`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'upload',
        files: [
          { fileName: 'page-a.csv', csvText: csvA },
          { fileName: 'page-b.csv', csvText: csvB },
        ],
      }),
    }),
    { params: Promise.resolve({ id: supplier.id }) }
  );
  const uploaded = (await uploadRes.json()) as {
    success?: boolean;
    list?: { id: string; sourceFileName: string; lines: Array<{ rawName: string }> };
  };
  assert.equal(uploadRes.status, 200);
  assert.equal(uploaded.list?.lines.length, 2);
  assert.match(uploaded.list?.sourceFileName ?? '', /page-a\.csv.*page-b\.csv/);

  const csvC = `Supplier SKU,Product name,Pack,Unit cost,Unit\nC1,Gamma,1,3.00,units\n`;
  const appendRes = await uploadPriceList(
    new NextRequest(`http://localhost/api/admin/suppliers/${supplier.id}/price-lists`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'upload',
        appendToListId: uploaded.list?.id,
        files: [{ fileName: 'page-c.csv', csvText: csvC }],
      }),
    }),
    { params: Promise.resolve({ id: supplier.id }) }
  );
  const appended = (await appendRes.json()) as { success?: boolean; list?: { lines: unknown[]; sourceFileName: string } };
  assert.equal(appendRes.status, 200);
  assert.equal(appended.list?.lines.length, 3);
  assert.match(appended.list?.sourceFileName ?? '', /page-c\.csv/);

  const reopenRes = await getPriceLists(
    new NextRequest(
      `http://localhost/api/admin/suppliers/${supplier.id}/price-lists?listId=${uploaded.list?.id}`
    ),
    { params: Promise.resolve({ id: supplier.id }) }
  );
  const reopened = (await reopenRes.json()) as { success?: boolean; list?: { lines: unknown[] } };
  assert.equal(reopenRes.status, 200);
  assert.equal(reopened.list?.lines.length, 3);

  const draftDeleteDefaultStoreId = await getDefaultStoreId(prisma);
  assert.ok(draftDeleteDefaultStoreId);
  const activeList = await prisma.supplierPriceList.create({
    data: {
      storeId: draftDeleteDefaultStoreId,
      supplierId: supplier.id,
      effectiveFrom: new Date(),
      uploadedBy: managerId,
      status: 'ACTIVE',
      sourceFileName: 'active.csv',
    },
  });
  const blockedDelete = await uploadPriceList(
    new NextRequest(`http://localhost/api/admin/suppliers/${supplier.id}/price-lists`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'delete', listId: activeList.id }),
    }),
    { params: Promise.resolve({ id: supplier.id }) }
  );
  assert.equal(blockedDelete.status, 400);

  const draftId = uploaded.list?.id;
  assert.ok(draftId);
  const deleteRes = await uploadPriceList(
    new NextRequest(`http://localhost/api/admin/suppliers/${supplier.id}/price-lists`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'delete', listId: draftId }),
    }),
    { params: Promise.resolve({ id: supplier.id }) }
  );
  assert.equal(deleteRes.status, 200);
  const gone = await prisma.supplierPriceList.findUnique({ where: { id: draftId } });
  assert.equal(gone, null);

  t.after(async () => {
    await prisma.supplierPriceList.delete({ where: { id: activeList.id } }).catch(() => undefined);
  });
});