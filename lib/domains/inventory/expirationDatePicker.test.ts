import assert from 'node:assert/strict';
import test from 'node:test';
import { InventoryLocation } from '@prisma/client';
import { prisma } from '@/lib/domains/inventory/ledger';
import {
  expiryMonthModel,
  fefoLotGraceStatus,
  formatExpiryDisplay,
  isSelectableExpiryDay,
  shiftExpiryMonth,
} from '@/lib/domains/inventory/expirationDatePicker';
import { postProductReceipt, postReceipt, setInventoryLotExpiration } from '@/lib/domains/inventory/stock';
import { isFreshloopCiTestDatabase } from '@/lib/testing/databaseTestGuard';

const hasCiDb = isFreshloopCiTestDatabase(process.env.DATABASE_URL);
const NOW = new Date('2026-12-19T17:00:00.000Z');

function dayCells(anchor: string, minYmd: string, todayYmd: string) {
  return expiryMonthModel(anchor, minYmd, todayYmd).cells.flatMap((cell) =>
    cell.kind === 'day' ? [cell] : []
  );
}

test('expiry calendar keeps a 7-column month and disables days before the received date', () => {
  const december = expiryMonthModel('2026-12-19', '2026-12-19', '2026-12-19');
  assert.equal(december.cells.length % 7, 0);
  assert.ok(december.cells.length >= 28);
  const days = dayCells('2026-12-19', '2026-12-19', '2026-12-19');
  assert.equal(days.length, 31);
  assert.equal(days.find((day) => day.ymd === '2026-12-18')?.disabled, true);
  assert.equal(days.find((day) => day.ymd === '2026-12-19')?.disabled, false);
  assert.equal(days.find((day) => day.ymd === '2026-12-19')?.isToday, true);
  assert.equal(days.find((day) => day.ymd === '2026-12-20')?.disabled, false);

  const january = dayCells('2027-01-15', '2026-12-19', '2026-12-19');
  assert.equal(january.length, 31);
  assert.equal(january.every((day) => !day.disabled), true);

  const leap = dayCells('2028-02-10', '2028-02-01', '2028-02-01');
  assert.equal(leap.length, 29);
  assert.equal(leap.some((day) => day.ymd === '2028-02-29'), true);
  const common = dayCells('2027-02-10', '2027-02-01', '2027-02-01');
  assert.equal(common.length, 28);
  assert.equal(common.some((day) => day.ymd === '2027-02-29'), false);

  assert.equal(shiftExpiryMonth('2026-12-19', 1), '2027-01-01');
  assert.equal(shiftExpiryMonth('2026-01-31', -1), '2025-12-01');
  assert.equal(shiftExpiryMonth('2024-01-31', 1), '2024-02-01');
  assert.equal(isSelectableExpiryDay('2026-12-18', '2026-12-19'), false);
  assert.equal(isSelectableExpiryDay('2026-12-19', '2026-12-19'), true);
  assert.equal(isSelectableExpiryDay('2027-06-01', '2026-12-19'), true);
  assert.equal(isSelectableExpiryDay('2027-02-29', '2026-01-01'), false);
  assert.equal(formatExpiryDisplay('2026-12-28'), 'Dec 28, 2026');
});

test('fefoLotGraceStatus uses Toronto calendar days at the grace boundaries', () => {
  const receivedToday = fefoLotGraceStatus({
    receivedAt: '2026-12-19T17:00:00.000Z',
    expirationDate: null,
    graceDays: 2,
    now: NOW,
  });
  assert.deepEqual(receivedToday, { kind: 'within_grace', daysRemaining: 2 });

  const dueToday = fefoLotGraceStatus({
    receivedAt: '2026-12-17T17:00:00.000Z',
    expirationDate: null,
    graceDays: 2,
    now: NOW,
  });
  assert.deepEqual(dueToday, { kind: 'within_grace', daysRemaining: 0 });

  const overdue = fefoLotGraceStatus({
    receivedAt: '2026-12-16T17:00:00.000Z',
    expirationDate: null,
    graceDays: 2,
    now: NOW,
  });
  assert.deepEqual(overdue, { kind: 'overdue', daysOverdue: 1 });

  const zeroGraceToday = fefoLotGraceStatus({
    receivedAt: NOW,
    expirationDate: null,
    graceDays: 0,
    now: NOW,
  });
  assert.deepEqual(zeroGraceToday, { kind: 'within_grace', daysRemaining: 0 });

  const zeroGraceYesterday = fefoLotGraceStatus({
    receivedAt: '2026-12-18T17:00:00.000Z',
    expirationDate: null,
    graceDays: 0,
    now: NOW,
  });
  assert.deepEqual(zeroGraceYesterday, { kind: 'overdue', daysOverdue: 1 });

  const dated = fefoLotGraceStatus({
    receivedAt: '2026-12-01T17:00:00.000Z',
    expirationDate: '2026-12-21T17:00:00.000Z',
    graceDays: 0,
    now: NOW,
  });
  assert.deepEqual(dated, { kind: 'set', daysLeft: 2 });
});

test('setInventoryLotExpiration allows the Toronto received day', { skip: !hasCiDb }, async (t) => {
  try {
    await prisma.$connect();
  } catch (error) {
    if (process.env.CI === 'true') throw error;
    t.skip('Database unreachable.');
    return;
  }

  const stamp = `fefo-exp-${Date.now()}`;
  const product = await prisma.product.create({
    data: {
      name: `FEFO expiry ${stamp}`,
      department: 'PRODUCE',
      shelfLifeDays: 4,
      rotationMode: 'EXPIRATION_DATE',
    },
  });
  const lot = await prisma.inventoryLot.create({
    data: {
      productId: product.id,
      location: InventoryLocation.Retail_Floor,
      qtyRemaining: 3,
      unitCostAtTime: 1.25,
      receivedAt: new Date('2026-12-19T20:00:00.000Z'),
    },
  });
  t.after(async () => {
    await prisma.inventoryLot.deleteMany({ where: { productId: product.id } });
    await prisma.inventoryTransaction.deleteMany({ where: { productId: product.id } });
    await prisma.product.delete({ where: { id: product.id } });
  });

  await setInventoryLotExpiration({
    lotId: lot.id,
    productId: product.id,
    expirationDate: '2026-12-19T12:00:00.000Z',
  });
  const saved = await prisma.inventoryLot.findUnique({ where: { id: lot.id } });
  assert.equal(saved?.expirationDate?.toISOString(), '2026-12-19T12:00:00.000Z');

  await assert.rejects(
    () =>
      setInventoryLotExpiration({
        lotId: lot.id,
        productId: product.id,
        expirationDate: '2026-12-18T12:00:00.000Z',
      }),
    /before the received date/
  );
});

test('FEFO receipts store a blank expiration and FIFO receipts keep shelf life', { skip: !hasCiDb }, async (t) => {
  try {
    await prisma.$connect();
  } catch (error) {
    if (process.env.CI === 'true') throw error;
    t.skip('Database unreachable.');
    return;
  }

  const stamp = `fefo-rcv-${Date.now()}`;
  const fefo = await prisma.product.create({
    data: {
      name: `FEFO receive ${stamp}`,
      department: 'PRODUCE',
      shelfLifeDays: 5,
      rotationMode: 'EXPIRATION_DATE',
      standardCost: 1,
      retailPrice: 2,
    },
  });
  const fifo = await prisma.product.create({
    data: {
      name: `FIFO receive ${stamp}`,
      department: 'PRODUCE',
      shelfLifeDays: 5,
      rotationMode: 'FRESHNESS_WINDOW',
      standardCost: 1,
      retailPrice: 2,
    },
  });
  const ids = [fefo.id, fifo.id];
  t.after(async () => {
    await prisma.inventoryLot.deleteMany({ where: { productId: { in: ids } } });
    await prisma.inventoryTransaction.deleteMany({ where: { productId: { in: ids } } });
    await prisma.product.deleteMany({ where: { id: { in: ids } } });
  });

  const receipt = async (productId: string, itemName: string) =>
    postReceipt({
      itemName,
      productId,
      casesReceived: 1,
      caseCost: 4,
      packSize: 1,
      splitFactor: 1,
      retailPrice: 2,
      staffId: `staff-${stamp}`,
      department: 'PRODUCE',
      supplier: 'Dock',
    });

  const fefoReceipt = await receipt(fefo.id, fefo.name);
  assert.equal(fefoReceipt.posted, true);
  const fefoLot = await prisma.inventoryLot.findFirst({ where: { productId: fefo.id } });
  const fefoTx = await prisma.inventoryTransaction.findFirst({
    where: { productId: fefo.id, transactionType: 'Receive' },
  });
  assert.equal(fefoLot?.expirationDate, null);
  assert.equal(fefoTx?.expirationDate, null);

  const fefoDirect = await postProductReceipt({
    productId: fefo.id,
    quantityUnits: 2,
    unitCostAtTime: 1,
    staffId: `staff-${stamp}`,
    referenceId: `RCV-FEFO-${stamp}`,
  });
  const fefoDirectTx = await prisma.inventoryTransaction.findUnique({
    where: { id: fefoDirect.transactionId },
  });
  const fefoDirectLot = await prisma.inventoryLot.findFirst({
    where: { productId: fefo.id, receiveReferenceId: `RCV-FEFO-${stamp}` },
  });
  assert.equal(fefoDirectTx?.expirationDate, null);
  assert.equal(fefoDirectLot?.expirationDate, null);

  const fifoReceipt = await receipt(fifo.id, fifo.name);
  assert.equal(fifoReceipt.posted, true);
  const fifoLot = await prisma.inventoryLot.findFirst({ where: { productId: fifo.id } });
  const fifoTx = await prisma.inventoryTransaction.findFirst({
    where: { productId: fifo.id, transactionType: 'Receive' },
  });
  assert.ok(fifoLot?.expirationDate instanceof Date);
  assert.ok(fifoTx?.expirationDate instanceof Date);

  const fifoDirect = await postProductReceipt({
    productId: fifo.id,
    quantityUnits: 2,
    unitCostAtTime: 1,
    staffId: `staff-${stamp}`,
    referenceId: `RCV-FIFO-${stamp}`,
  });
  const fifoDirectTx = await prisma.inventoryTransaction.findUnique({
    where: { id: fifoDirect.transactionId },
  });
  assert.ok(fifoDirectTx?.expirationDate instanceof Date);
});
