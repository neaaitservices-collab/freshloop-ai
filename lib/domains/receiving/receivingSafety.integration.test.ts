import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { InventoryLedgerError, prisma } from '@/lib/domains/inventory/ledger';
import { getCurrentStock } from '@/lib/domains/inventory/ledger';
import { postInvoiceReceiptBatch } from '@/lib/domains/receiving/invoiceReceiptBatch';
import { postReceivingLogToInventory } from '@/lib/domains/receiving/receivingLogPost';
import { PACK_CHANGE_CONFIRMATION_REQUIRED_CODE } from '@/lib/domains/receiving/packChangeGuard';
import { canRunDbIntegrationTests } from '@/lib/testing/databaseTestGuard';

const hasDb = canRunDbIntegrationTests();

function deliveryId(): string {
  return randomUUID();
}

async function cleanupProduct(productId: string): Promise<void> {
  const deliveries = await prisma.receivingDelivery.findMany({
    where: { catalogProductId: productId },
    select: { id: true },
  });
  const deliveryIds = deliveries.map((row) => row.id);
  await prisma.ledgerIdempotencyKey.deleteMany({
    where: { key: { in: deliveryIds.map((id) => `recv:${id}`) } },
  });
  await prisma.receivingDelivery.deleteMany({ where: { id: { in: deliveryIds } } });
  await prisma.inventoryLot.deleteMany({ where: { productId } });
  await prisma.inventoryTransaction.deleteMany({ where: { productId } });
  await prisma.product.deleteMany({ where: { id: productId } });
}

function receiveInput(
  product: { id: string; name: string },
  overrides: Record<string, unknown> = {}
) {
  return {
    itemName: product.name,
    productId: product.id,
    casesReceived: 1,
    caseCost: 12,
    packSize: 10,
    splitFactor: 1,
    retailUnit: 'units' as const,
    marginMode: '40' as const,
    currentRetailPrice: 3,
    department: 'PRODUCE',
    externalLogId: deliveryId(),
    ...overrides,
  };
}

test(
  'weighed single-line receive preserves case pack when receiveCaseCost is null or 40',
  { skip: !hasDb },
  async (t) => {
    try {
      await prisma.$connect();
    } catch {
      t.skip('Database unreachable.');
      return;
    }

    for (const receiveCaseCost of [null, 40] as const) {
      const stamp = `${Date.now()}-${receiveCaseCost ?? 'null'}`;
      const product = await prisma.product.create({
        data: {
          name: `Weighed bag ${stamp}`,
          department: 'PRODUCE',
          casePackSize: 10,
          receivePackSize: 10,
          splitFactor: 1,
          unitType: 'UNIT',
          packMeasureUnit: 'each',
          standardCost: 1.4,
          receiveCaseCost,
          retailPrice: 3,
          shelfLifeDays: 7,
        },
      });
      t.after(async () => {
        await cleanupProduct(product.id);
      });

      const posted = await postReceivingLogToInventory(
        receiveInput(product, {
          originalUnitAbbrev: 'LBS',
          retailUnit: 'units',
          packSize: 10,
          caseCost: 8,
        }),
        'test-staff',
        null
      );
      assert.equal(posted.stock.posted, true, JSON.stringify(posted.stock));
      const stored = await prisma.product.findUnique({
        where: { id: product.id },
        select: {
          casePackSize: true,
          receivePackSize: true,
          unitType: true,
          receiveCaseCost: true,
        },
      });
      assert.equal(stored?.casePackSize, 10);
      assert.equal(stored?.receivePackSize, 10);
      assert.equal(stored?.unitType, 'UNIT');
      assert.equal(stored?.receiveCaseCost, receiveCaseCost);
    }
  }
);

test(
  'mismatched pack size requires a choice and neither choice rescales on-hand stock',
  { skip: !hasDb },
  async (t) => {
    try {
      await prisma.$connect();
    } catch {
      t.skip('Database unreachable.');
      return;
    }

    const stamp = `pack-${Date.now()}`;
    const product = await prisma.product.create({
      data: {
        name: `Pack guard ${stamp}`,
        department: 'PRODUCE',
        casePackSize: 25,
        receivePackSize: 25,
        splitFactor: 1,
        unitType: 'UNIT',
        standardCost: 1,
        receiveCaseCost: 25,
        retailPrice: 2,
        shelfLifeDays: 7,
      },
    });
    t.after(async () => {
      await cleanupProduct(product.id);
    });

    const seed = await postReceivingLogToInventory(
      receiveInput(product, { packSize: 25, casesReceived: 1, caseCost: 25 }),
      'test-staff',
      null
    );
    assert.equal(seed.stock.posted, true);
    const onHandBefore = await getCurrentStock(product.id);

    await assert.rejects(
      () =>
        postReceivingLogToInventory(
          receiveInput(product, { packSize: 20, casesReceived: 1, caseCost: 20 }),
          'test-staff',
          null
        ),
      (error: unknown) => {
        assert.ok(error instanceof InventoryLedgerError);
        assert.equal(error.code, PACK_CHANGE_CONFIRMATION_REQUIRED_CODE);
        assert.equal(error.statusCode, 409);
        return true;
      }
    );
    const unchanged = await prisma.product.findUnique({
      where: { id: product.id },
      select: { casePackSize: true, receivePackSize: true },
    });
    assert.equal(unchanged?.casePackSize, 25);
    assert.equal(unchanged?.receivePackSize, 25);
    assert.equal(await getCurrentStock(product.id), onHandBefore);

    const kept = await postReceivingLogToInventory(
      receiveInput(product, {
        packSize: 20,
        casesReceived: 1,
        caseCost: 20,
        packChangeChoice: 'keep_saved',
      }),
      'test-staff',
      null
    );
    assert.equal(kept.stock.posted, true, JSON.stringify(kept.stock));
    if (kept.stock.posted) assert.equal(kept.stock.unitsAdded, 25);
    const afterKeep = await prisma.product.findUnique({
      where: { id: product.id },
      select: { casePackSize: true, receivePackSize: true },
    });
    assert.equal(afterKeep?.receivePackSize, 25);

    const updated = await postReceivingLogToInventory(
      receiveInput(product, {
        packSize: 20,
        casesReceived: 1,
        caseCost: 20,
        packChangeChoice: 'update_pack',
      }),
      'test-staff',
      null
    );
    assert.equal(updated.stock.posted, true, JSON.stringify(updated.stock));
    if (updated.stock.posted) assert.equal(updated.stock.unitsAdded, 20);
    const afterUpdate = await prisma.product.findUnique({
      where: { id: product.id },
      select: { casePackSize: true, receivePackSize: true },
    });
    assert.equal(afterUpdate?.receivePackSize, 20);
    const onHandAfter = await getCurrentStock(product.id);
    assert.equal(onHandAfter, onHandBefore + 25 + 20);
  }
);

test(
  'a positive case cost that rounds to $0.0000 is rejected',
  { skip: !hasDb },
  async (t) => {
    try {
      await prisma.$connect();
    } catch {
      t.skip('Database unreachable.');
      return;
    }

    const stamp = `tiny-${Date.now()}`;
    const product = await prisma.product.create({
      data: {
        name: `Tiny cost ${stamp}`,
        department: 'PRODUCE',
        casePackSize: 1,
        receivePackSize: 1,
        splitFactor: 1,
        standardCost: 1,
        retailPrice: 2,
        shelfLifeDays: 7,
      },
    });
    t.after(async () => {
      await cleanupProduct(product.id);
    });

    await assert.rejects(
      () =>
        postReceivingLogToInventory(
          receiveInput(product, {
            packSize: 300000,
            splitFactor: 1,
            caseCost: 10,
            packChangeChoice: 'update_pack',
          }),
          'test-staff',
          null
        ),
      (error: unknown) => {
        assert.ok(error instanceof InventoryLedgerError);
        assert.equal(error.code, 'UNIT_COST_ROUNDS_TO_ZERO');
        assert.equal(error.statusCode, 409);
        assert.match(error.message, /rounds to \$0\.0000/);
        return true;
      }
    );
    const stored = await prisma.product.findUnique({
      where: { id: product.id },
      select: { standardCost: true },
    });
    assert.equal(stored?.standardCost, 1);
  }
);

test(
  'batch commit skips a delivery charge line and does not post stock',
  { skip: !hasDb },
  async (t) => {
    try {
      await prisma.$connect();
    } catch {
      t.skip('Database unreachable.');
      return;
    }

    const stamp = `batch-${Date.now()}`;
    const product = await prisma.product.create({
      data: {
        name: `Roma tomato ${stamp}`,
        department: 'PRODUCE',
        casePackSize: 1,
        receivePackSize: 1,
        splitFactor: 1,
        standardCost: 2,
        retailPrice: 3,
        shelfLifeDays: 7,
      },
    });
    t.after(async () => {
      await cleanupProduct(product.id);
      await prisma.product.deleteMany({ where: { name: `Delivery charge ${stamp}` } });
    });

    const result = await prisma.$transaction((tx) =>
      postInvoiceReceiptBatch(
        tx,
        [
          receiveInput(product, { packSize: 1, caseCost: 8, itemName: product.name }),
          {
            itemName: `Delivery charge ${stamp}`,
            casesReceived: 1,
            caseCost: 15,
            packSize: 1,
            splitFactor: 1,
            retailUnit: 'units',
            marginMode: '40',
            currentRetailPrice: 0,
            department: 'PRODUCE',
            originalUnitAbbrev: 'cases',
            externalLogId: deliveryId(),
          },
        ],
        { staffId: 'test-staff', supplierName: 'Dock' }
      )
    );
    assert.equal(result.postedRows.length, 1);
    assert.equal(result.postedRows[0]?.itemName, product.name);
    const charge = await prisma.product.findFirst({ where: { name: `Delivery charge ${stamp}` } });
    assert.equal(charge, null);
    assert.equal(await getCurrentStock(product.id), 1);
  }
);

test(
  'single-line receive does not post a delivery charge',
  { skip: !hasDb },
  async (t) => {
    try {
      await prisma.$connect();
    } catch {
      t.skip('Database unreachable.');
      return;
    }

    const stamp = `single-charge-${Date.now()}`;
    const itemName = `Delivery charge ${stamp}`;
    const posted = await postReceivingLogToInventory(
      {
        itemName,
        casesReceived: 1,
        caseCost: 15,
        packSize: 1,
        splitFactor: 1,
        retailUnit: 'units',
        marginMode: '40',
        currentRetailPrice: 0,
        department: 'PRODUCE',
        originalUnitAbbrev: 'cases',
        externalLogId: deliveryId(),
      },
      'test-staff',
      null
    );
    assert.equal(posted.stock.posted, false);
    if (!posted.stock.posted) {
      assert.match(posted.stock.reason ?? '', /not stock/);
    }
    const created = await prisma.product.findFirst({ where: { name: itemName } });
    t.after(async () => {
      if (created) await cleanupProduct(created.id);
    });
    assert.equal(created, null);
  }
);

test(
  'catalogCreateNew on an existing product still requires a pack-change choice',
  { skip: !hasDb },
  async (t) => {
    try {
      await prisma.$connect();
    } catch {
      t.skip('Database unreachable.');
      return;
    }

    const stamp = `create-flag-${Date.now()}`;
    const product = await prisma.product.create({
      data: {
        name: `Existing pack ${stamp}`,
        department: 'PRODUCE',
        casePackSize: 25,
        receivePackSize: 25,
        splitFactor: 1,
        standardCost: 1,
        retailPrice: 2,
        shelfLifeDays: 7,
      },
    });
    t.after(async () => {
      await cleanupProduct(product.id);
    });

    await assert.rejects(
      () =>
        postReceivingLogToInventory(
          receiveInput(product, {
            packSize: 20,
            catalogCreateNew: true,
          }),
          'test-staff',
          null
        ),
      (error: unknown) => {
        assert.ok(error instanceof InventoryLedgerError);
        assert.equal(error.code, PACK_CHANGE_CONFIRMATION_REQUIRED_CODE);
        return true;
      }
    );
  }
);

test(
  'a split-factor-only change requires a pack-change choice',
  { skip: !hasDb },
  async (t) => {
    try {
      await prisma.$connect();
    } catch {
      t.skip('Database unreachable.');
      return;
    }

    const stamp = `split-${Date.now()}`;
    const product = await prisma.product.create({
      data: {
        name: `Split pack ${stamp}`,
        department: 'PRODUCE',
        casePackSize: 12,
        receivePackSize: 12,
        splitFactor: 1,
        standardCost: 1,
        retailPrice: 2,
        shelfLifeDays: 7,
      },
    });
    t.after(async () => {
      await cleanupProduct(product.id);
    });

    await assert.rejects(
      () =>
        postReceivingLogToInventory(
          receiveInput(product, {
            packSize: 12,
            splitFactor: 2,
          }),
          'test-staff',
          null
        ),
      (error: unknown) => {
        assert.ok(error instanceof InventoryLedgerError);
        assert.equal(error.code, PACK_CHANGE_CONFIRMATION_REQUIRED_CODE);
        return true;
      }
    );
  }
);
