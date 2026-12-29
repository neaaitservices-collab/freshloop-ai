import assert from 'node:assert/strict';
import test from 'node:test';
import { NextRequest } from 'next/server';
import { setReceivingStaffTestAuth } from '@/lib/auth/receivingStaffTestAuth';
import type { AuthSessionUser } from '@/lib/auth/staffSnapshot';
import { prisma } from '@/lib/db/prisma';
import { getDefaultStoreId } from '@/lib/domains/stores/activeStore';
import { canRunDbIntegrationTests } from '@/lib/testing/databaseTestGuard';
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
