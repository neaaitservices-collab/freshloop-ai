import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { InventoryLocation, TransactionType } from '@prisma/client';
import { prisma } from '@/lib/domains/inventory/ledger';
import { consumeLotsFifo, createLotOnReceive } from '@/lib/domains/inventory/lots';
import {
  canRunDbIntegrationTests,
  connectIntegrationDbOrSkip,
} from '@/lib/testing/databaseTestGuard';

const hasDb = canRunDbIntegrationTests();

async function seedLotWithLedger(input: {
  productId: string;
  referenceId: string;
  qty: number;
  expirationDate: Date;
  receivedAt: Date;
}): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await createLotOnReceive(tx, {
      productId: input.productId,
      location: InventoryLocation.Retail_Floor,
      qty: input.qty,
      unitCostAtTime: 1,
      expirationDate: input.expirationDate,
      receivedAt: input.receivedAt,
      receiveReferenceId: input.referenceId,
    });
    await tx.inventoryTransaction.create({
      data: {
        productId: input.productId,
        staffId: 'lot-rotation-test',
        qtyChange: input.qty,
        transactionType: TransactionType.Receive,
        fromLocation: InventoryLocation.External_Vendor,
        toLocation: InventoryLocation.Retail_Floor,
        unitCostAtTime: 1,
        referenceId: input.referenceId,
      },
    });
  });
}

describe('lot consumption effective rotation mode', { skip: !hasDb }, () => {
  test('department FEFO with no product pick consumes earliest expiry first', async (t) => {
    await connectIntegrationDbOrSkip(() => prisma.$connect(), t.skip.bind(t));

    const stamp = `lot-fefo-dept-${Date.now()}`;
    const dept = await prisma.departmentRef.findFirst({
      where: { code: 'PRODUCE' },
      select: { id: true },
    });
    assert.ok(dept?.id);

    await prisma.departmentRef.update({
      where: { id: dept.id },
      data: { defaultRotationMode: 'EXPIRATION_DATE' },
    });

    const product = await prisma.product.create({
      data: {
        name: `Lot dept FEFO ${stamp}`,
        department: 'PRODUCE',
        departmentId: dept.id,
        rotationMode: 'FRESHNESS_WINDOW',
        rotationModeSetAt: null,
        retailPrice: 1,
        standardCost: 1,
        shelfLifeDays: 7,
      },
    });

    t.after(async () => {
      await prisma.departmentRef.update({
        where: { id: dept.id },
        data: { defaultRotationMode: null },
      });
      await prisma.inventoryTransaction.deleteMany({ where: { productId: product.id } });
      await prisma.inventoryLot.deleteMany({ where: { productId: product.id } });
      await prisma.product.delete({ where: { id: product.id } });
    });

    const early = new Date('2026-06-01T12:00:00.000Z');
    const late = new Date('2026-07-01T12:00:00.000Z');
    const recvEarly = new Date('2026-01-02T12:00:00.000Z');
    const recvLate = new Date('2026-01-01T12:00:00.000Z');

    await seedLotWithLedger({
      productId: product.id,
      referenceId: `lot-late-${stamp}`,
      qty: 2,
      expirationDate: late,
      receivedAt: recvLate,
    });
    await seedLotWithLedger({
      productId: product.id,
      referenceId: `lot-early-${stamp}`,
      qty: 2,
      expirationDate: early,
      receivedAt: recvEarly,
    });

    const allocations = await prisma.$transaction(async (tx) =>
      consumeLotsFifo(tx, {
        productId: product.id,
        location: InventoryLocation.Retail_Floor,
        qty: 1,
      })
    );

    const consumed = await prisma.inventoryLot.findUnique({
      where: { id: allocations[0]!.lotId },
      select: { expirationDate: true },
    });
    assert.equal(consumed?.expirationDate?.toISOString(), early.toISOString());
  });

  test('product rotation override wins over department default', async (t) => {
    await connectIntegrationDbOrSkip(() => prisma.$connect(), t.skip.bind(t));

    const stamp = `lot-fifo-product-${Date.now()}`;
    const dept = await prisma.departmentRef.findFirst({
      where: { code: 'PRODUCE' },
      select: { id: true },
    });
    assert.ok(dept?.id);

    await prisma.departmentRef.update({
      where: { id: dept.id },
      data: { defaultRotationMode: 'EXPIRATION_DATE' },
    });

    const product = await prisma.product.create({
      data: {
        name: `Lot product FIFO ${stamp}`,
        department: 'PRODUCE',
        departmentId: dept.id,
        rotationMode: 'FRESHNESS_WINDOW',
        rotationModeSetAt: new Date(),
        retailPrice: 1,
        standardCost: 1,
        shelfLifeDays: 7,
      },
    });

    t.after(async () => {
      await prisma.departmentRef.update({
        where: { id: dept.id },
        data: { defaultRotationMode: null },
      });
      await prisma.inventoryTransaction.deleteMany({ where: { productId: product.id } });
      await prisma.inventoryLot.deleteMany({ where: { productId: product.id } });
      await prisma.product.delete({ where: { id: product.id } });
    });

    const early = new Date('2026-06-01T12:00:00.000Z');
    const late = new Date('2026-07-01T12:00:00.000Z');
    const recvFirst = new Date('2026-01-01T12:00:00.000Z');
    const recvSecond = new Date('2026-01-02T12:00:00.000Z');

    await seedLotWithLedger({
      productId: product.id,
      referenceId: `fifo-second-${stamp}`,
      qty: 2,
      expirationDate: early,
      receivedAt: recvSecond,
    });
    await seedLotWithLedger({
      productId: product.id,
      referenceId: `fifo-first-${stamp}`,
      qty: 2,
      expirationDate: late,
      receivedAt: recvFirst,
    });

    const allocations = await prisma.$transaction(async (tx) =>
      consumeLotsFifo(tx, {
        productId: product.id,
        location: InventoryLocation.Retail_Floor,
        qty: 1,
      })
    );

    const consumed = await prisma.inventoryLot.findUnique({
      where: { id: allocations[0]!.lotId },
      select: { receivedAt: true },
    });
    assert.equal(consumed?.receivedAt.toISOString(), recvFirst.toISOString());
  });

  test('without department defaults consumption falls back to FIFO', async (t) => {
    await connectIntegrationDbOrSkip(() => prisma.$connect(), t.skip.bind(t));

    const stamp = `lot-fifo-default-${Date.now()}`;
    const product = await prisma.product.create({
      data: {
        name: `Lot default FIFO ${stamp}`,
        department: 'PRODUCE',
        rotationMode: 'EXPIRATION_DATE',
        rotationModeSetAt: null,
        retailPrice: 1,
        standardCost: 1,
        shelfLifeDays: 7,
      },
    });

    t.after(async () => {
      await prisma.inventoryTransaction.deleteMany({ where: { productId: product.id } });
      await prisma.inventoryLot.deleteMany({ where: { productId: product.id } });
      await prisma.product.delete({ where: { id: product.id } });
    });

    const early = new Date('2026-06-01T12:00:00.000Z');
    const late = new Date('2026-07-01T12:00:00.000Z');
    const recvFirst = new Date('2026-01-01T12:00:00.000Z');
    const recvSecond = new Date('2026-01-02T12:00:00.000Z');

    await seedLotWithLedger({
      productId: product.id,
      referenceId: `def-second-${stamp}`,
      qty: 2,
      expirationDate: early,
      receivedAt: recvSecond,
    });
    await seedLotWithLedger({
      productId: product.id,
      referenceId: `def-first-${stamp}`,
      qty: 2,
      expirationDate: late,
      receivedAt: recvFirst,
    });

    const allocations = await prisma.$transaction(async (tx) =>
      consumeLotsFifo(tx, {
        productId: product.id,
        location: InventoryLocation.Retail_Floor,
        qty: 1,
      })
    );

    const consumed = await prisma.inventoryLot.findUnique({
      where: { id: allocations[0]!.lotId },
      select: { receivedAt: true },
    });
    assert.equal(consumed?.receivedAt.toISOString(), recvFirst.toISOString());
  });
});