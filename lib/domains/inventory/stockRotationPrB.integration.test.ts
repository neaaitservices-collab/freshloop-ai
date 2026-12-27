import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { InventoryLocation, TransactionType } from '@prisma/client';
import { prisma } from '@/lib/domains/inventory/ledger';
import {
  alignLotsToLedger,
  consumeLotsFifo,
  createLotOnReceive,
} from '@/lib/domains/inventory/lots';
import { recordProductSale } from '@/lib/domains/inventory/recordSale';
import { getStockLevel, moveRetailStock } from '@/lib/domains/inventory/stock';
import { InventoryLedgerError } from '@/lib/domains/inventory/ledger';
import {
  canRunDbIntegrationTests,
  connectIntegrationDbOrSkip,
} from '@/lib/testing/databaseTestGuard';

const hasDb = canRunDbIntegrationTests();

async function seedFloor(input: {
  productId: string;
  referenceId: string;
  qty: number;
  expirationDate: Date | null;
  receivedAt: Date;
  unitCost?: number;
}) {
  await prisma.$transaction(async (tx) => {
    await createLotOnReceive(tx, {
      productId: input.productId,
      location: InventoryLocation.Retail_Floor,
      qty: input.qty,
      unitCostAtTime: input.unitCost ?? 2.5,
      expirationDate: input.expirationDate,
      receivedAt: input.receivedAt,
      receiveReferenceId: input.referenceId,
    });
    await tx.inventoryTransaction.create({
      data: {
        productId: input.productId,
        staffId: 'rotation-pr-b',
        qtyChange: input.qty,
        transactionType: TransactionType.Receive,
        fromLocation: InventoryLocation.External_Vendor,
        toLocation: InventoryLocation.Retail_Floor,
        unitCostAtTime: input.unitCost ?? 2.5,
        referenceId: input.referenceId,
      },
    });
  });
}

describe('Sprint 6 PR B stock rotation integration', { skip: !hasDb }, () => {
  test('dated product consumes earliest expiry without explicit rotationModeSetAt', async (t) => {
    await connectIntegrationDbOrSkip(() => prisma.$connect(), t.skip.bind(t));
    const stamp = `pr-b-fefo-${Date.now()}`;
    const product = await prisma.product.create({
      data: {
        name: `PRB FEFO ${stamp}`,
        department: 'PRODUCE',
        rotationMode: 'FRESHNESS_WINDOW',
        rotationModeSetAt: null,
        shelfLifeDays: 7,
        shelfLifeSetAt: new Date(),
        retailPrice: 5,
        standardCost: 1,
      },
    });
    t.after(async () => {
      await prisma.inventoryLotConsumption.deleteMany({ where: { productId: product.id } });
      await prisma.inventoryTransaction.deleteMany({ where: { productId: product.id } });
      await prisma.inventoryLot.deleteMany({ where: { productId: product.id } });
      await prisma.product.delete({ where: { id: product.id } });
    });

    await seedFloor({
      productId: product.id,
      referenceId: `late-${stamp}`,
      qty: 3,
      expirationDate: new Date('2028-08-01T00:00:00.000Z'),
      receivedAt: new Date('2026-01-01T00:00:00.000Z'),
    });
    await seedFloor({
      productId: product.id,
      referenceId: `early-${stamp}`,
      qty: 3,
      expirationDate: new Date('2028-06-01T00:00:00.000Z'),
      receivedAt: new Date('2026-02-01T00:00:00.000Z'),
    });

    const allocations = await prisma.$transaction((tx) =>
      consumeLotsFifo(tx, {
        productId: product.id,
        location: InventoryLocation.Retail_Floor,
        qty: 1,
      })
    );
    const lot = await prisma.inventoryLot.findUnique({
      where: { id: allocations[0]!.lotId },
      select: { expirationDate: true },
    });
    assert.equal(lot?.expirationDate?.toISOString(), new Date('2028-06-01T00:00:00.000Z').toISOString());
  });

  test('sale unitCostAtTime uses lot cost; realized price stays retail', async (t) => {
    await connectIntegrationDbOrSkip(() => prisma.$connect(), t.skip.bind(t));
    const stamp = `pr-b-cost-${Date.now()}`;
    const product = await prisma.product.create({
      data: {
        name: `PRB cost ${stamp}`,
        department: 'GROCERY',
        retailPrice: 9.99,
        standardCost: 1,
      },
    });
    t.after(async () => {
      await prisma.inventoryLotConsumption.deleteMany({ where: { productId: product.id } });
      await prisma.inventoryTransaction.deleteMany({ where: { productId: product.id } });
      await prisma.inventoryLot.deleteMany({ where: { productId: product.id } });
      await prisma.product.delete({ where: { id: product.id } });
    });

    await seedFloor({
      productId: product.id,
      referenceId: `rcv-${stamp}`,
      qty: 5,
      expirationDate: null,
      receivedAt: new Date(),
      unitCost: 3.25,
    });

    const sale = await recordProductSale({
      productId: product.id,
      quantity: 1,
      staffId: 'rotation-pr-b',
      unitPriceOverride: 9.99,
    });
    const tx = await prisma.inventoryTransaction.findUnique({ where: { id: sale.transactionId } });
    assert.equal(tx?.realizedUnitPrice, 9.99);
    assert.equal(tx?.unitCostAtTime, 3.25);
    const consumptions = await prisma.inventoryLotConsumption.findMany({
      where: { transactionId: sale.transactionId },
    });
    assert.equal(consumptions.length, 1);
    assert.equal(consumptions[0]!.unitCost, 3.25);
  });

  test('expired floor stock excluded from usableOnHand', async (t) => {
    await connectIntegrationDbOrSkip(() => prisma.$connect(), t.skip.bind(t));
    const stamp = `pr-b-usable-${Date.now()}`;
    const product = await prisma.product.create({
      data: {
        name: `PRB usable ${stamp}`,
        department: 'PRODUCE',
        retailPrice: 4,
        standardCost: 1,
      },
    });
    t.after(async () => {
      await prisma.inventoryLotConsumption.deleteMany({ where: { productId: product.id } });
      await prisma.inventoryTransaction.deleteMany({ where: { productId: product.id } });
      await prisma.inventoryLot.deleteMany({ where: { productId: product.id } });
      await prisma.product.delete({ where: { id: product.id } });
    });

    const expired = new Date('2020-01-01T00:00:00.000Z');
    await seedFloor({
      productId: product.id,
      referenceId: `exp-${stamp}`,
      qty: 4,
      expirationDate: expired,
      receivedAt: new Date('2019-01-01T00:00:00.000Z'),
    });
    await seedFloor({
      productId: product.id,
      referenceId: `fresh-${stamp}`,
      qty: 2,
      expirationDate: new Date('2030-01-01T00:00:00.000Z'),
      receivedAt: new Date(),
    });

    const level = await getStockLevel(product.id);
    assert.equal(level.onHand, 6);
    assert.ok((level.usableOnHand ?? 0) <= 2);
    assert.ok((level.expiredFloorQty ?? 0) >= 4);
  });

  test('expired retail floor stock rescues to kitchen prep preserving lot dates and cost', async (t) => {
    await connectIntegrationDbOrSkip(() => prisma.$connect(), t.skip.bind(t));
    const stamp = `pr-b-rescue-exp-${Date.now()}`;
    const product = await prisma.product.create({
      data: {
        name: `PRB rescue expired ${stamp}`,
        department: 'PRODUCE',
        retailPrice: 4,
        standardCost: 1,
      },
    });
    t.after(async () => {
      await prisma.inventoryLotConsumption.deleteMany({ where: { productId: product.id } });
      await prisma.inventoryTransaction.deleteMany({ where: { productId: product.id } });
      await prisma.inventoryLot.deleteMany({ where: { productId: product.id } });
      await prisma.product.delete({ where: { id: product.id } });
    });

    const expirationDate = new Date('2020-01-01T00:00:00.000Z');
    const receivedAt = new Date('2019-06-15T12:00:00.000Z');
    const unitCost = 3.75;
    await seedFloor({
      productId: product.id,
      referenceId: `rescue-exp-${stamp}`,
      qty: 29,
      expirationDate,
      receivedAt,
      unitCost,
    });

    const rescued = await moveRetailStock(product.id, 'rescue', 'rotation-pr-b', 1);
    assert.equal(rescued.units, 1);

    const prepLot = await prisma.inventoryLot.findFirst({
      where: {
        productId: product.id,
        location: InventoryLocation.Kitchen_Prep,
        qtyRemaining: { gt: 0 },
      },
    });
    assert.ok(prepLot);
    assert.equal(prepLot!.expirationDate?.toISOString(), expirationDate.toISOString());
    assert.equal(prepLot!.receivedAt.toISOString(), receivedAt.toISOString());
    assert.equal(Number(prepLot!.unitCostAtTime), unitCost);

    await assert.rejects(
      () => moveRetailStock(product.id, 'rescue', 'rotation-pr-b', 30),
      (error: unknown) =>
        error instanceof InventoryLedgerError && error.code === 'QTY_OVER_ON_HAND'
    );

    const fullRescue = await moveRetailStock(product.id, 'rescue', 'rotation-pr-b', 28);
    assert.equal(fullRescue.units, 28);
    const prepTotal = await prisma.inventoryLot.aggregate({
      where: { productId: product.id, location: InventoryLocation.Kitchen_Prep },
      _sum: { qtyRemaining: true },
    });
    assert.equal(Number(prepTotal._sum.qtyRemaining ?? 0), 29);
  });

  test('POS sale skips expired lots but keeps ledger and expired layer until waste', async (t) => {
    await connectIntegrationDbOrSkip(() => prisma.$connect(), t.skip.bind(t));
    const stamp = `pr-b-exp-pos-${Date.now()}`;
    const product = await prisma.product.create({
      data: {
        name: `PRB POS expired ${stamp}`,
        department: 'PRODUCE',
        retailPrice: 4,
        standardCost: 1,
      },
    });
    t.after(async () => {
      await prisma.inventoryLotConsumption.deleteMany({ where: { productId: product.id } });
      await prisma.inventoryTransaction.deleteMany({ where: { productId: product.id } });
      await prisma.inventoryLot.deleteMany({ where: { productId: product.id } });
      await prisma.product.delete({ where: { id: product.id } });
    });

    await seedFloor({
      productId: product.id,
      referenceId: `only-exp-${stamp}`,
      qty: 7,
      expirationDate: new Date('2020-01-01T00:00:00.000Z'),
      receivedAt: new Date('2019-06-01T00:00:00.000Z'),
    });

    await recordProductSale({
      productId: product.id,
      quantity: 3,
      staffId: 'rotation-pr-b',
      allowNegativeStock: true,
      unitPriceOverride: 4,
    });

    const expiredLot = await prisma.inventoryLot.findFirst({
      where: { productId: product.id, qtyRemaining: { gt: 0 } },
    });
    assert.equal(expiredLot?.qtyRemaining, 7);

    await prisma.$transaction(async (tx) => {
      await alignLotsToLedger(tx, {
        productId: product.id,
        location: InventoryLocation.Retail_Floor,
      });
    });
    const still = await prisma.inventoryLot.findFirst({
      where: { productId: product.id, qtyRemaining: { gt: 0 } },
    });
    assert.equal(still?.qtyRemaining, 7);
  });
});