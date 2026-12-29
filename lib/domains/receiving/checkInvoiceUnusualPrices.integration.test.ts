import assert from 'node:assert/strict';
import test from 'node:test';
import { NextRequest } from 'next/server';
import { setReceivingStaffTestAuth } from '@/lib/auth/receivingStaffTestAuth';
import type { AuthSessionUser } from '@/lib/auth/staffSnapshot';
import { prisma } from '@/lib/db/prisma';
import { getDefaultStoreId } from '@/lib/domains/stores/activeStore';
import { canRunDbIntegrationTests } from '@/lib/testing/databaseTestGuard';
import { setUnusualInvoicePriceTestFailure } from '@/lib/domains/receiving/unusualInvoicePrice';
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

test(
  'check-invoice returns unusualPrices for a create-new price-list code and leaves priceJumps unchanged',
  { skip: !hasDb },
  async (t) => {
    try {
      await prisma.$connect();
      await prisma.supplierPriceList.count();
    } catch {
      t.skip('Database unreachable or price list migration not applied.');
      return;
    }

    const stamp = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    const clerkId = `clerk-unusual-${stamp}`;
    const store = await prisma.store.create({
      data: { slug: `unusual-store-${stamp}`, name: `Unusual price store ${stamp}` },
    });
    const supplier = await prisma.supplier.create({ data: { name: `Unusual supplier ${stamp}` } });
    const product = await prisma.product.create({
      data: {
        name: `Unusual product ${stamp}`,
        department: 'PRODUCE',
        unitType: 'UNIT',
        standardCost: 1,
        receiveCaseCost: 5,
        retailPrice: 8,
        catalogActive: true,
        barcode: `UN-${stamp}`,
      },
    });
    const defaultStoreId = (await getDefaultStoreId(prisma)) ?? store.id;
    const list = await prisma.supplierPriceList.create({
      data: {
        storeId: defaultStoreId,
        supplierId: supplier.id,
        effectiveFrom: new Date(),
        uploadedBy: clerkId,
        status: 'ACTIVE',
        sourceFileName: 'unusual.csv',
        lines: {
          create: {
            supplierSku: `NEW-${stamp.slice(-6).toUpperCase()}`,
            rawName: 'Create new beets',
            unitCost: 2,
            unit: 'case',
          },
        },
      },
    });

    t.after(async () => {
      setReceivingStaffTestAuth(null);
      await prisma.supplierPriceListLine.deleteMany({ where: { listId: list.id } }).catch(() => undefined);
      await prisma.supplierPriceList.deleteMany({ where: { id: list.id } }).catch(() => undefined);
      await prisma.product.delete({ where: { id: product.id } }).catch(() => undefined);
      await prisma.supplier.delete({ where: { id: supplier.id } }).catch(() => undefined);
      await prisma.store.delete({ where: { id: store.id } }).catch(() => undefined);
    });

    setReceivingStaffTestAuth(async () => user('RECEIVING_CLERK', clerkId));
    const sku = `NEW-${stamp.slice(-6).toUpperCase()}`;
    const response = await checkInvoice(
      new NextRequest(`http://localhost/api/admin/suppliers/${supplier.id}/price-lists/check-invoice`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          lines: [
            {
              productId: product.id,
              quantity: 2,
              invoiceUnitCost: 10,
              invoiceUnit: 'CASE',
            },
            {
              supplierCode: sku,
              lineName: 'Create new beets',
              quantity: 1,
              invoiceUnitCost: 3,
              invoiceUnit: 'CASE',
              createNew: true,
            },
          ],
        }),
      }),
      { params: Promise.resolve({ id: supplier.id }) }
    );
    const json = (await response.json()) as {
      success?: boolean;
      priceJumps?: Array<{
        lineIndex: number;
        productId: string;
        priorReceiveCaseCost: number;
        invoiceCost: number;
        changePct: number;
      }>;
      priceJumpThresholdPct?: number;
      unusualPrices?: Array<{
        lineIndex: number;
        usual: number;
        invoice: number;
        pctChange: number;
        basis: string;
        source: string;
      }>;
    };

    assert.equal(response.status, 200);
    assert.equal(json.success, true);
    assert.equal(json.priceJumps?.length, 1);
    assert.equal(json.priceJumps?.[0]?.lineIndex, 0);
    assert.equal(json.priceJumps?.[0]?.productId, product.id);
    assert.equal(json.priceJumps?.[0]?.priorReceiveCaseCost, 5);
    assert.equal(json.priceJumps?.[0]?.invoiceCost, 10);
    assert.equal(json.priceJumps?.[0]?.changePct, 100);
    assert.equal(typeof json.priceJumpThresholdPct, 'number');

    const created = json.unusualPrices?.find((row) => row.lineIndex === 1);
    assert.ok(created);
    assert.equal(created.usual, 2);
    assert.equal(created.invoice, 3);
    assert.equal(created.pctChange, 50);
    assert.equal(created.basis, 'case');
    assert.equal(created.source, 'price_list');
  }
);

test(
  'ReceivingDelivery fallback flags a matched line with no catalog or list cost',
  { skip: !hasDb },
  async (t) => {
    try {
      await prisma.$connect();
      await prisma.receivingDelivery.count();
    } catch {
      t.skip('Database unreachable.');
      return;
    }

    const stamp = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    const clerkId = `clerk-delivery-${stamp}`;
    const storeId = (await getDefaultStoreId(prisma)) ?? (
      await prisma.store.create({
        data: { slug: `delivery-store-${stamp}`, name: `Delivery store ${stamp}` },
      })
    ).id;
    const supplier = await prisma.supplier.create({ data: { name: `Delivery supplier ${stamp}` } });
    const product = await prisma.product.create({
      data: {
        name: `Delivery product ${stamp}`,
        department: 'PRODUCE',
        unitType: 'UNIT',
        standardCost: 1,
        receiveCaseCost: null,
        receivePackSize: 1,
        retailPrice: 8,
        catalogActive: true,
      },
    });
    const deliveryId = `del-unusual-${stamp}`;
    await prisma.receivingDelivery.create({
      data: {
        id: deliveryId,
        payloadHash: `hash-${stamp}`,
        itemName: product.name,
        productId: product.id,
        catalogProductId: product.id,
        casesReceived: 1,
        caseCost: 4,
        packSize: 1,
        splitFactor: 1,
        packUnitAbbrev: 'case',
        unitsAdded: 1,
        productName: product.name,
        storeId,
      },
    });

    t.after(async () => {
      setReceivingStaffTestAuth(null);
      await prisma.receivingDelivery.deleteMany({ where: { id: deliveryId } }).catch(() => undefined);
      await prisma.product.delete({ where: { id: product.id } }).catch(() => undefined);
      await prisma.supplier.delete({ where: { id: supplier.id } }).catch(() => undefined);
    });

    setReceivingStaffTestAuth(async () => user('RECEIVING_CLERK', clerkId));
    const response = await checkInvoice(
      new NextRequest(`http://localhost/api/admin/suppliers/${supplier.id}/price-lists/check-invoice`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          lines: [{ productId: product.id, quantity: 1, invoiceUnitCost: 10 }],
          unusualLines: [
            {
              productId: product.id,
              quantity: 1,
              invoiceUnitCost: 10,
              invoiceUnit: 'CASE',
            },
          ],
        }),
      }),
      { params: Promise.resolve({ id: supplier.id }) }
    );
    const json = (await response.json()) as {
      success?: boolean;
      unusualPriceCheck?: string;
      unusualPrices?: Array<{ source: string; usual: number; invoice: number }>;
    };
    assert.equal(response.status, 200);
    assert.equal(json.success, true);
    assert.equal(json.unusualPriceCheck, 'ok');
    assert.equal(json.unusualPrices?.[0]?.source, 'last_invoice');
    assert.equal(json.unusualPrices?.[0]?.usual, 4);
    assert.equal(json.unusualPrices?.[0]?.invoice, 10);
  }
);

test(
  'last delivery usual cost stays inside the operational store',
  { skip: !hasDb },
  async (t) => {
    try {
      await prisma.$connect();
      await prisma.receivingDelivery.count();
    } catch {
      t.skip('Database unreachable.');
      return;
    }

    const stamp = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    const clerkId = `clerk-scope-${stamp}`;
    const defaultStoreId = await getDefaultStoreId(prisma);
    assert.ok(defaultStoreId);
    const otherStore = await prisma.store.create({
      data: { slug: `other-unusual-${stamp}`, name: `Other unusual store ${stamp}` },
    });
    const supplier = await prisma.supplier.create({ data: { name: `Scope supplier ${stamp}` } });
    const product = await prisma.product.create({
      data: {
        name: `Scope product ${stamp}`,
        department: 'PRODUCE',
        unitType: 'UNIT',
        receiveCaseCost: null,
        receivePackSize: 1,
        retailPrice: 8,
        catalogActive: true,
      },
    });
    const inScopeId = `del-in-${stamp}`;
    const outScopeId = `del-out-${stamp}`;
    await prisma.receivingDelivery.create({
      data: {
        id: inScopeId,
        payloadHash: `in-${stamp}`,
        itemName: product.name,
        productId: product.id,
        catalogProductId: product.id,
        casesReceived: 1,
        caseCost: 10,
        packSize: 1,
        splitFactor: 1,
        packUnitAbbrev: 'case',
        unitsAdded: 1,
        productName: product.name,
        storeId: defaultStoreId,
      },
    });
    await prisma.receivingDelivery.create({
      data: {
        id: outScopeId,
        payloadHash: `out-${stamp}`,
        itemName: product.name,
        productId: product.id,
        catalogProductId: product.id,
        casesReceived: 1,
        caseCost: 20,
        packSize: 1,
        splitFactor: 1,
        packUnitAbbrev: 'case',
        unitsAdded: 1,
        productName: product.name,
        storeId: otherStore.id,
      },
    });

    t.after(async () => {
      setReceivingStaffTestAuth(null);
      await prisma.receivingDelivery.deleteMany({ where: { id: { in: [inScopeId, outScopeId] } } }).catch(() => undefined);
      await prisma.product.delete({ where: { id: product.id } }).catch(() => undefined);
      await prisma.supplier.delete({ where: { id: supplier.id } }).catch(() => undefined);
      await prisma.store.delete({ where: { id: otherStore.id } }).catch(() => undefined);
    });

    setReceivingStaffTestAuth(async () => user('RECEIVING_CLERK', clerkId));
    const response = await checkInvoice(
      new NextRequest(`http://localhost/api/admin/suppliers/${supplier.id}/price-lists/check-invoice`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          lines: [{ productId: product.id, quantity: 1, invoiceUnitCost: 10.2 }],
          unusualLines: [
            {
              productId: product.id,
              quantity: 1,
              invoiceUnitCost: 10.2,
              invoiceUnit: 'CASE',
            },
          ],
        }),
      }),
      { params: Promise.resolve({ id: supplier.id }) }
    );
    const json = (await response.json()) as {
      success?: boolean;
      unusualPriceCheck?: string;
      unusualPrices?: Array<{ usual: number }>;
    };
    assert.equal(response.status, 200);
    assert.equal(json.unusualPriceCheck, 'ok');
    assert.equal(json.unusualPrices?.length ?? 0, 0);
  }
);

test(
  'unusual-price failure keeps priceJumps and returns an error status',
  { skip: !hasDb },
  async (t) => {
    try {
      await prisma.$connect();
    } catch {
      t.skip('Database unreachable.');
      return;
    }

    const stamp = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    const clerkId = `clerk-fail-${stamp}`;
    const supplier = await prisma.supplier.create({ data: { name: `Fail supplier ${stamp}` } });
    const product = await prisma.product.create({
      data: {
        name: `Fail product ${stamp}`,
        department: 'PRODUCE',
        unitType: 'UNIT',
        receiveCaseCost: 5,
        retailPrice: 8,
        catalogActive: true,
      },
    });

    t.after(async () => {
      setUnusualInvoicePriceTestFailure(false);
      setReceivingStaffTestAuth(null);
      await prisma.product.delete({ where: { id: product.id } }).catch(() => undefined);
      await prisma.supplier.delete({ where: { id: supplier.id } }).catch(() => undefined);
    });

    setReceivingStaffTestAuth(async () => user('RECEIVING_CLERK', clerkId));
    setUnusualInvoicePriceTestFailure(true);
    const response = await checkInvoice(
      new NextRequest(`http://localhost/api/admin/suppliers/${supplier.id}/price-lists/check-invoice`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          lines: [{ productId: product.id, quantity: 1, invoiceUnitCost: 10 }],
          unusualLines: [
            {
              productId: product.id,
              quantity: 1,
              invoiceUnitCost: 10,
              invoiceUnit: 'CASE',
            },
          ],
        }),
      }),
      { params: Promise.resolve({ id: supplier.id }) }
    );
    const json = (await response.json()) as {
      success?: boolean;
      priceJumps?: Array<{ productId: string; invoiceCost: number }>;
      unusualPriceCheck?: string;
      unusualPrices?: unknown;
    };
    assert.equal(response.status, 200);
    assert.equal(json.success, true);
    assert.equal(json.priceJumps?.length, 1);
    assert.equal(json.priceJumps?.[0]?.productId, product.id);
    assert.equal(json.priceJumps?.[0]?.invoiceCost, 10);
    assert.equal(json.unusualPriceCheck, 'error');
    assert.equal(json.unusualPrices, undefined);
  }
);
