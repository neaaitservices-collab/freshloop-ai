import assert from 'node:assert/strict';
import test from 'node:test';
import {
  Department,
  InventoryLocation,
  ProductionDepartmentTransferStatus,
  TransactionType,
} from '@prisma/client';
import { prisma } from '@/lib/domains/inventory/ledger';
import { invalidateInventoryCaches } from '@/lib/domains/inventory/inventoryCache';
import { createLotOnReceive } from '@/lib/domains/inventory/lots';
import {
  assertCanConfirmProductionDepartmentTransfer,
  assertCanSendProductionDepartmentTransfer,
  cancelProductionDepartmentTransfer,
  confirmProductionDepartmentTransfer,
  operationalStoreIdForTransfers,
  sendProductionDepartmentTransfer,
} from '@/lib/domains/inventory/productionDepartmentTransfers';
import { InventoryLedgerError } from '@/lib/domains/inventory/ledger';
import {
  getStockLevel,
  moveProductionToFloor,
  moveProductionToWaste,
  moveRetailStock,
} from '@/lib/domains/inventory/stock';
import { recordProductSale } from '@/lib/domains/inventory/recordSale';
import { subInventoryTabsForRole } from '@/lib/domains/inventory/subInventoryView';
import { canRunDbIntegrationTests } from '@/lib/testing/databaseTestGuard';

const hasDb = canRunDbIntegrationTests();

async function seedProductionProduct(input: {
  stamp: string;
  qty: number;
  department?: Department;
  unitCostAtTime?: number;
  expirationDate?: Date | null;
  receivedAt?: Date;
}) {
  const product = await prisma.product.create({
    data: {
      name: `PDT ${input.stamp}`,
      department: input.department ?? Department.DELI_KITCHEN,
      standardCost: input.unitCostAtTime ?? 2,
      retailPrice: 5,
      casePackSize: 1,
      unitType: 'UNIT',
      isManufactured: true,
    },
  });
  await prisma.$transaction(async (tx) => {
    await createLotOnReceive(tx, {
      productId: product.id,
      location: InventoryLocation.Deli_Grab_N_Go,
      qty: input.qty,
      unitCostAtTime: input.unitCostAtTime ?? 2,
      expirationDate: input.expirationDate ?? null,
      receivedAt: input.receivedAt ?? null,
      receiveReferenceId: `${input.stamp}-prod`,
    });
    await tx.inventoryTransaction.create({
      data: {
        productId: product.id,
        staffId: `staff-${input.stamp}`,
        qtyChange: input.qty,
        transactionType: TransactionType.Production_Output,
        fromLocation: InventoryLocation.Kitchen_Prep,
        toLocation: InventoryLocation.Deli_Grab_N_Go,
        unitCostAtTime: input.unitCostAtTime ?? 2,
        referenceId: `${input.stamp}-ledger`,
      },
    });
  });
  invalidateInventoryCaches();
  return product;
}

async function sumLotQty(
  productId: string,
  location: InventoryLocation,
  department?: Department
): Promise<number> {
  const lots = await prisma.inventoryLot.findMany({
    where: {
      productId,
      location,
      qtyRemaining: { gt: 0 },
      ...(department ? { department } : {}),
    },
  });
  return Number(lots.reduce((s, lot) => s + lot.qtyRemaining, 0).toFixed(4));
}

async function sumAllLotQty(productId: string): Promise<number> {
  const lots = await prisma.inventoryLot.findMany({
    where: { productId, qtyRemaining: { gt: 0 } },
  });
  return Number(lots.reduce((s, lot) => s + lot.qtyRemaining, 0).toFixed(4));
}

test('send reserves production stock without ledger rows; confirm moves department lot', {
  skip: !hasDb,
}, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }
  const stamp = `pdt-${Date.now()}`;
  const product = await prisma.product.create({
    data: {
      name: `PDT out ${stamp}`,
      department: Department.DELI_KITCHEN,
      standardCost: 2,
      retailPrice: 5,
      casePackSize: 1,
      unitType: 'UNIT',
      isManufactured: true,
    },
  });
  await prisma.$transaction(async (tx) => {
    await createLotOnReceive(tx, {
      productId: product.id,
      location: InventoryLocation.Deli_Grab_N_Go,
      qty: 8,
      unitCostAtTime: 2,
      receiveReferenceId: `${stamp}-prod`,
    });
    await tx.inventoryTransaction.create({
      data: {
        productId: product.id,
        staffId: `staff-${stamp}`,
        qtyChange: 8,
        transactionType: TransactionType.Production_Output,
        fromLocation: InventoryLocation.Kitchen_Prep,
        toLocation: InventoryLocation.Deli_Grab_N_Go,
        unitCostAtTime: 2,
        referenceId: `${stamp}-ledger`,
      },
    });
  });
  invalidateInventoryCaches();
  const beforeTxCount = await prisma.inventoryTransaction.count({
    where: { productId: product.id },
  });
  const send = await sendProductionDepartmentTransfer({
    actor: { id: 'chef-1', role: 'DELI_CHEF', extraRoles: [] },
    productId: product.id,
    destinationDepartment: Department.PRODUCE,
    quantity: 3,
    clientMutationId: `${stamp}-send-1`,
  });
  assert.equal(send.transfer.status, ProductionDepartmentTransferStatus.PENDING);
  const afterSendTx = await prisma.inventoryTransaction.count({
    where: { productId: product.id },
  });
  assert.equal(afterSendTx, beforeTxCount);
  const over = sendProductionDepartmentTransfer({
    actor: { id: 'chef-1', role: 'DELI_CHEF', extraRoles: [] },
    productId: product.id,
    destinationDepartment: Department.PRODUCE,
    quantity: 6,
    clientMutationId: `${stamp}-send-2`,
  });
  await assert.rejects(over);
  const confirm = await confirmProductionDepartmentTransfer({
    actor: { id: 'floor-1', role: 'FLOOR_STAFF', extraRoles: [] },
    transferId: send.transfer.id,
    quantityReceived: 3,
    confirmMutationId: `${stamp}-confirm-1`,
  });
  assert.ok(confirm.level);
  const catalog = await prisma.product.findUnique({ where: { id: product.id } });
  assert.equal(catalog?.department, Department.DELI_KITCHEN);
  const floorLot = await prisma.inventoryLot.findFirst({
    where: {
      productId: product.id,
      location: InventoryLocation.Retail_Floor,
      department: Department.PRODUCE,
      qtyRemaining: { gt: 0 },
    },
  });
  assert.ok(floorLot);
  const level = await getStockLevel(product.id);
  assert.ok((level.productionQty ?? 0) >= 5);
});

test('production department transfer roles and idempotent send', () => {
  assert.throws(() =>
    assertCanSendProductionDepartmentTransfer({ role: 'INVENTORY_MANAGER', extraRoles: [] })
  );
  assert.throws(() =>
    assertCanConfirmProductionDepartmentTransfer({ role: 'PRODUCTION_STAFF', extraRoles: [] })
  );
  assert.doesNotThrow(() =>
    assertCanSendProductionDepartmentTransfer({ role: 'DELI_CHEF', extraRoles: [] })
  );
  assert.doesNotThrow(() =>
    assertCanConfirmProductionDepartmentTransfer({ role: 'FLOOR_STAFF', extraRoles: [] })
  );
});

test('send idempotent clientMutationId returns same transfer without duplicate rows', {
  skip: !hasDb,
}, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }
  const stamp = `pdt-idem-${Date.now()}`;
  const product = await prisma.product.create({
    data: {
      name: `PDT idem ${stamp}`,
      department: Department.DELI_KITCHEN,
      standardCost: 1,
      retailPrice: 4,
      casePackSize: 1,
      unitType: 'UNIT',
      isManufactured: true,
    },
  });
  await prisma.$transaction(async (tx) => {
    await createLotOnReceive(tx, {
      productId: product.id,
      location: InventoryLocation.Deli_Grab_N_Go,
      qty: 5,
      unitCostAtTime: 1,
      receiveReferenceId: `${stamp}-prod`,
    });
    await tx.inventoryTransaction.create({
      data: {
        productId: product.id,
        staffId: `staff-${stamp}`,
        qtyChange: 5,
        transactionType: TransactionType.Production_Output,
        fromLocation: InventoryLocation.Kitchen_Prep,
        toLocation: InventoryLocation.Deli_Grab_N_Go,
        unitCostAtTime: 1,
        referenceId: `${stamp}-ledger`,
      },
    });
  });
  invalidateInventoryCaches();
  const mutationId = `${stamp}-idem`;
  const first = await sendProductionDepartmentTransfer({
    actor: { id: 'chef-1', role: 'DELI_CHEF', extraRoles: [] },
    productId: product.id,
    destinationDepartment: Department.DAIRY,
    quantity: 2,
    clientMutationId: mutationId,
  });
  const second = await sendProductionDepartmentTransfer({
    actor: { id: 'chef-1', role: 'DELI_CHEF', extraRoles: [] },
    productId: product.id,
    destinationDepartment: Department.DAIRY,
    quantity: 2,
    clientMutationId: mutationId,
  });
  assert.equal(first.transfer.id, second.transfer.id);
  const count = await prisma.productionDepartmentTransfer.count({
    where: { clientMutationId: mutationId },
  });
  assert.equal(count, 1);
});

test('double confirm or confirm after cancel returns conflict', {
  skip: !hasDb,
}, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }
  const stamp = `pdt-conf-${Date.now()}`;
  const product = await prisma.product.create({
    data: {
      name: `PDT conf ${stamp}`,
      department: Department.BAKERY,
      standardCost: 1,
      retailPrice: 3,
      casePackSize: 1,
      unitType: 'UNIT',
      isManufactured: true,
    },
  });
  await prisma.$transaction(async (tx) => {
    await createLotOnReceive(tx, {
      productId: product.id,
      location: InventoryLocation.Deli_Grab_N_Go,
      qty: 4,
      unitCostAtTime: 1,
      receiveReferenceId: `${stamp}-prod`,
    });
    await tx.inventoryTransaction.create({
      data: {
        productId: product.id,
        staffId: `staff-${stamp}`,
        qtyChange: 4,
        transactionType: TransactionType.Production_Output,
        fromLocation: InventoryLocation.Kitchen_Prep,
        toLocation: InventoryLocation.Deli_Grab_N_Go,
        unitCostAtTime: 1,
        referenceId: `${stamp}-ledger`,
      },
    });
  });
  invalidateInventoryCaches();
  const send = await sendProductionDepartmentTransfer({
    actor: { id: 'chef-1', role: 'DELI_CHEF', extraRoles: [] },
    productId: product.id,
    destinationDepartment: Department.GROCERY,
    quantity: 2,
    clientMutationId: `${stamp}-send`,
  });
  await cancelProductionDepartmentTransfer({
    actor: { id: 'chef-1', role: 'DELI_CHEF', extraRoles: [] },
    transferId: send.transfer.id,
  });
  await assert.rejects(
    () =>
      confirmProductionDepartmentTransfer({
        actor: { id: 'floor-1', role: 'FLOOR_STAFF', extraRoles: [] },
        transferId: send.transfer.id,
        quantityReceived: 2,
      }),
  );
  const freshSend = await sendProductionDepartmentTransfer({
    actor: { id: 'chef-1', role: 'DELI_CHEF', extraRoles: [] },
    productId: product.id,
    destinationDepartment: Department.GROCERY,
    quantity: 1,
    clientMutationId: `${stamp}-send-2`,
  });
  await confirmProductionDepartmentTransfer({
    actor: { id: 'floor-1', role: 'FLOOR_STAFF', extraRoles: [] },
    transferId: freshSend.transfer.id,
    quantityReceived: 1,
    confirmMutationId: `${stamp}-c1`,
  });
  await assert.rejects(
  () =>
    confirmProductionDepartmentTransfer({
      actor: { id: 'floor-1', role: 'FLOOR_STAFF', extraRoles: [] },
      transferId: freshSend.transfer.id,
      quantityReceived: 1,
    }),
    (err: unknown) => err instanceof InventoryLedgerError && err.statusCode === 409
  );
});

test('cross-store isolation rejects mutations against another store transfer', {
  skip: !hasDb,
}, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }
  const stamp = `pdt-xstore-${Date.now()}`;
  const product = await seedProductionProduct({ stamp, qty: 5 });
  const currentStoreId = await operationalStoreIdForTransfers();
  assert.ok(currentStoreId);
  const otherStore = await prisma.store.create({
    data: { slug: `pdt-other-${stamp}`, name: `Other ${stamp}` },
  });
  t.after(async () => {
    await prisma.productionDepartmentTransfer.deleteMany({ where: { storeId: otherStore.id } });
    await prisma.store.delete({ where: { id: otherStore.id } }).catch(() => undefined);
    await prisma.inventoryTransaction.deleteMany({ where: { productId: product.id } });
    await prisma.inventoryLot.deleteMany({ where: { productId: product.id } });
    await prisma.productionDepartmentTransfer.deleteMany({ where: { productId: product.id } });
    await prisma.product.delete({ where: { id: product.id } }).catch(() => undefined);
  });
  const sharedClientId = `${stamp}-client-shared`;
  const sharedConfirmId = `${stamp}-confirm-shared`;
  const otherPending = await prisma.productionDepartmentTransfer.create({
    data: {
      storeId: otherStore.id,
      productId: product.id,
      destinationDepartment: Department.PRODUCE,
      quantitySent: 2,
      status: ProductionDepartmentTransferStatus.PENDING,
      sentByStaffId: 'other-staff',
      clientMutationId: sharedClientId,
    },
  });
  await prisma.productionDepartmentTransfer.create({
    data: {
      storeId: otherStore.id,
      productId: product.id,
      destinationDepartment: Department.DAIRY,
      quantitySent: 1,
      quantityReceived: 1,
      status: ProductionDepartmentTransferStatus.CONFIRMED,
      sentByStaffId: 'other-staff',
      confirmedByStaffId: 'other-recv',
      confirmedAt: new Date(),
      confirmMutationId: sharedConfirmId,
      clientMutationId: `${stamp}-other-confirmed`,
    },
  });
  const beforeCount = await prisma.productionDepartmentTransfer.count({
    where: { storeId: currentStoreId },
  });
  await assert.rejects(
    () =>
      sendProductionDepartmentTransfer({
        actor: { id: 'chef-1', role: 'DELI_CHEF', extraRoles: [] },
        productId: product.id,
        destinationDepartment: Department.PRODUCE,
        quantity: 1,
        clientMutationId: sharedClientId,
      }),
    (err: unknown) => err instanceof InventoryLedgerError && err.statusCode === 404
  );
  const afterSendCount = await prisma.productionDepartmentTransfer.count({
    where: { storeId: currentStoreId },
  });
  assert.equal(afterSendCount, beforeCount);
  await assert.rejects(
    () =>
      confirmProductionDepartmentTransfer({
        actor: { id: 'floor-1', role: 'FLOOR_STAFF', extraRoles: [] },
        transferId: '00000000-0000-0000-0000-000000000099',
        quantityReceived: 1,
        confirmMutationId: sharedConfirmId,
      }),
    (err: unknown) => err instanceof InventoryLedgerError && err.statusCode === 404
  );
  await assert.rejects(
    () =>
      confirmProductionDepartmentTransfer({
        actor: { id: 'floor-1', role: 'FLOOR_STAFF', extraRoles: [] },
        transferId: otherPending.id,
        quantityReceived: 1,
      }),
    (err: unknown) => err instanceof InventoryLedgerError && err.statusCode === 404
  );
  const otherPendingReload = await prisma.productionDepartmentTransfer.findUniqueOrThrow({
    where: { id: otherPending.id },
  });
  assert.equal(otherPendingReload.status, ProductionDepartmentTransferStatus.PENDING);
  await assert.rejects(
    () =>
      cancelProductionDepartmentTransfer({
        actor: { id: 'chef-1', role: 'DELI_CHEF', extraRoles: [] },
        transferId: otherPending.id,
      }),
    (err: unknown) => err instanceof InventoryLedgerError && err.statusCode === 404
  );
});

test('partial confirm releases unreceived reservation and moves partial qty', {
  skip: !hasDb,
}, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }
  const stamp = `pdt-partial-${Date.now()}`;
  const product = await seedProductionProduct({ stamp, qty: 8 });
  t.after(async () => {
    await prisma.productionDepartmentTransfer.deleteMany({ where: { productId: product.id } });
    await prisma.inventoryTransaction.deleteMany({ where: { productId: product.id } });
    await prisma.inventoryLot.deleteMany({ where: { productId: product.id } });
    await prisma.product.delete({ where: { id: product.id } }).catch(() => undefined);
  });
  const send = await sendProductionDepartmentTransfer({
    actor: { id: 'chef-1', role: 'DELI_CHEF', extraRoles: [] },
    productId: product.id,
    destinationDepartment: Department.PRODUCE,
    quantity: 5,
    clientMutationId: `${stamp}-send`,
  });
  const confirm = await confirmProductionDepartmentTransfer({
    actor: { id: 'floor-1', role: 'FLOOR_STAFF', extraRoles: [] },
    transferId: send.transfer.id,
    quantityReceived: 2,
    confirmMutationId: `${stamp}-confirm`,
  });
  assert.equal(confirm.transfer.status, ProductionDepartmentTransferStatus.CONFIRMED);
  assert.equal(confirm.transfer.quantitySent, 5);
  const saved = await prisma.productionDepartmentTransfer.findUniqueOrThrow({
    where: { id: send.transfer.id },
  });
  assert.equal(saved.quantityReceived, 2);
  assert.equal(await sumLotQty(product.id, InventoryLocation.Retail_Floor, Department.PRODUCE), 2);
  assert.equal(await sumLotQty(product.id, InventoryLocation.Deli_Grab_N_Go), 6);
  invalidateInventoryCaches();
  const followUp = await sendProductionDepartmentTransfer({
    actor: { id: 'chef-1', role: 'DELI_CHEF', extraRoles: [] },
    productId: product.id,
    destinationDepartment: Department.DAIRY,
    quantity: 6,
    clientMutationId: `${stamp}-send-2`,
  });
  assert.equal(followUp.transfer.quantitySent, 6);
});

test('confirm preserves lot economics and total qty across lots', {
  skip: !hasDb,
}, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }
  const stamp = `pdt-attrs-${Date.now()}`;
  const unitCost = 3.75;
  const expirationDate = new Date('2027-03-15T12:00:00.000Z');
  const receivedAt = new Date('2026-11-01T08:00:00.000Z');
  const product = await seedProductionProduct({
    stamp,
    qty: 4,
    unitCostAtTime: unitCost,
    expirationDate,
    receivedAt,
  });
  t.after(async () => {
    await prisma.productionDepartmentTransfer.deleteMany({ where: { productId: product.id } });
    await prisma.inventoryTransaction.deleteMany({ where: { productId: product.id } });
    await prisma.inventoryLot.deleteMany({ where: { productId: product.id } });
    await prisma.product.delete({ where: { id: product.id } }).catch(() => undefined);
  });
  const beforeTotal = await sumAllLotQty(product.id);
  const send = await sendProductionDepartmentTransfer({
    actor: { id: 'chef-1', role: 'DELI_CHEF', extraRoles: [] },
    productId: product.id,
    destinationDepartment: Department.PRODUCE,
    quantity: 2,
    clientMutationId: `${stamp}-send`,
  });
  await confirmProductionDepartmentTransfer({
    actor: { id: 'floor-1', role: 'FLOOR_STAFF', extraRoles: [] },
    transferId: send.transfer.id,
    quantityReceived: 2,
    confirmMutationId: `${stamp}-confirm`,
  });
  const afterTotal = await sumAllLotQty(product.id);
  assert.equal(afterTotal, beforeTotal);
  const floorLot = await prisma.inventoryLot.findFirst({
    where: {
      productId: product.id,
      location: InventoryLocation.Retail_Floor,
      department: Department.PRODUCE,
      qtyRemaining: { gt: 0 },
    },
  });
  assert.ok(floorLot);
  assert.equal(floorLot.unitCostAtTime, unitCost);
  assert.equal(floorLot.expirationDate?.toISOString(), expirationDate.toISOString());
  assert.equal(floorLot.receivedAt.toISOString(), receivedAt.toISOString());
  const catalog = await prisma.product.findUnique({ where: { id: product.id } });
  assert.equal(catalog?.department, Department.DELI_KITCHEN);
});

test('department-specific waste and sales hit only the matching floor slice', {
  skip: !hasDb,
}, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }
  const stamp = `pdt-dept-${Date.now()}`;
  const product = await seedProductionProduct({ stamp, qty: 10 });
  t.after(async () => {
    await prisma.inventoryLotConsumption.deleteMany({ where: { productId: product.id } });
    await prisma.productionDepartmentTransfer.deleteMany({ where: { productId: product.id } });
    await prisma.inventoryTransaction.deleteMany({ where: { productId: product.id } });
    await prisma.inventoryLot.deleteMany({ where: { productId: product.id } });
    await prisma.product.delete({ where: { id: product.id } }).catch(() => undefined);
  });
  const sendProduce = await sendProductionDepartmentTransfer({
    actor: { id: 'chef-1', role: 'DELI_CHEF', extraRoles: [] },
    productId: product.id,
    destinationDepartment: Department.PRODUCE,
    quantity: 4,
    clientMutationId: `${stamp}-produce`,
  });
  const sendDairy = await sendProductionDepartmentTransfer({
    actor: { id: 'chef-1', role: 'DELI_CHEF', extraRoles: [] },
    productId: product.id,
    destinationDepartment: Department.DAIRY,
    quantity: 4,
    clientMutationId: `${stamp}-dairy`,
  });
  await confirmProductionDepartmentTransfer({
    actor: { id: 'floor-1', role: 'FLOOR_STAFF', extraRoles: [] },
    transferId: sendProduce.transfer.id,
    quantityReceived: 4,
    confirmMutationId: `${stamp}-c-produce`,
  });
  await confirmProductionDepartmentTransfer({
    actor: { id: 'recv-1', role: 'RECEIVING_CLERK', extraRoles: [] },
    transferId: sendDairy.transfer.id,
    quantityReceived: 4,
    confirmMutationId: `${stamp}-c-dairy`,
  });
  invalidateInventoryCaches();
  assert.equal(await sumLotQty(product.id, InventoryLocation.Retail_Floor, Department.PRODUCE), 4);
  assert.equal(await sumLotQty(product.id, InventoryLocation.Retail_Floor, Department.DAIRY), 4);
  await moveRetailStock(product.id, 'waste', `staff-${stamp}`, 2, null, Department.PRODUCE);
  invalidateInventoryCaches();
  assert.equal(await sumLotQty(product.id, InventoryLocation.Retail_Floor, Department.PRODUCE), 2);
  assert.equal(await sumLotQty(product.id, InventoryLocation.Retail_Floor, Department.DAIRY), 4);
  const sale = await recordProductSale({
    productId: product.id,
    quantity: 1,
    staffId: `staff-${stamp}`,
    location: 'floor',
  });
  const consumptions = await prisma.inventoryLotConsumption.findMany({
    where: { transactionId: sale.transactionId },
    include: { lot: { select: { department: true } } },
  });
  assert.equal(consumptions.length, 1);
  const consumed = consumptions[0];
  assert.ok(consumed);
  const consumedDept = consumed.lot.department;
  assert.ok(consumedDept === Department.PRODUCE || consumedDept === Department.DAIRY);
  assert.equal(Number(consumed.qty), 1);
  invalidateInventoryCaches();
  const produceAfter = await sumLotQty(product.id, InventoryLocation.Retail_Floor, Department.PRODUCE);
  const dairyAfter = await sumLotQty(product.id, InventoryLocation.Retail_Floor, Department.DAIRY);
  if (consumedDept === Department.PRODUCE) {
    assert.equal(produceAfter, 1);
    assert.equal(dairyAfter, 4);
  } else {
    assert.equal(dairyAfter, 3);
    assert.equal(produceAfter, 2);
  }
});

test('concurrent confirm allows only one floor credit', {
  skip: !hasDb,
}, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }
  const stamp = `pdt-race-${Date.now()}`;
  const product = await seedProductionProduct({ stamp, qty: 6 });
  t.after(async () => {
    await prisma.productionDepartmentTransfer.deleteMany({ where: { productId: product.id } });
    await prisma.inventoryTransaction.deleteMany({ where: { productId: product.id } });
    await prisma.inventoryLot.deleteMany({ where: { productId: product.id } });
    await prisma.product.delete({ where: { id: product.id } }).catch(() => undefined);
  });
  const send = await sendProductionDepartmentTransfer({
    actor: { id: 'chef-1', role: 'DELI_CHEF', extraRoles: [] },
    productId: product.id,
    destinationDepartment: Department.GROCERY,
    quantity: 3,
    clientMutationId: `${stamp}-send`,
  });
  const beforeFloor = await sumLotQty(product.id, InventoryLocation.Retail_Floor, Department.GROCERY);
  const results = await Promise.allSettled([
    confirmProductionDepartmentTransfer({
      actor: { id: 'floor-1', role: 'FLOOR_STAFF', extraRoles: [] },
      transferId: send.transfer.id,
      quantityReceived: 3,
      confirmMutationId: `${stamp}-c1`,
    }),
    confirmProductionDepartmentTransfer({
      actor: { id: 'mgr-1', role: 'STORE_MANAGER', extraRoles: [] },
      transferId: send.transfer.id,
      quantityReceived: 3,
      confirmMutationId: `${stamp}-c2`,
    }),
  ]);
  const fulfilled = results.filter((r) => r.status === 'fulfilled');
  const rejected = results.filter((r) => r.status === 'rejected');
  assert.equal(fulfilled.length, 1);
  assert.equal(rejected.length, 1);
  const err = rejected[0] as PromiseRejectedResult;
  assert.ok(err.reason instanceof InventoryLedgerError);
  assert.equal((err.reason as InventoryLedgerError).statusCode, 409);
  const afterFloor = await sumLotQty(product.id, InventoryLocation.Retail_Floor, Department.GROCERY);
  assert.equal(afterFloor - beforeFloor, 3);
});

test('expired production stock can transfer and keeps expiration on floor lot', {
  skip: !hasDb,
}, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }
  const stamp = `pdt-exp-${Date.now()}`;
  const expiredOn = new Date('2019-06-01T00:00:00.000Z');
  const product = await seedProductionProduct({
    stamp,
    qty: 3,
    expirationDate: expiredOn,
    receivedAt: new Date('2019-01-01T00:00:00.000Z'),
  });
  t.after(async () => {
    await prisma.productionDepartmentTransfer.deleteMany({ where: { productId: product.id } });
    await prisma.inventoryTransaction.deleteMany({ where: { productId: product.id } });
    await prisma.inventoryLot.deleteMany({ where: { productId: product.id } });
    await prisma.product.delete({ where: { id: product.id } }).catch(() => undefined);
  });
  const send = await sendProductionDepartmentTransfer({
    actor: { id: 'chef-1', role: 'DELI_CHEF', extraRoles: [] },
    productId: product.id,
    destinationDepartment: Department.PRODUCE,
    quantity: 2,
    clientMutationId: `${stamp}-send`,
  });
  await confirmProductionDepartmentTransfer({
    actor: { id: 'floor-1', role: 'FLOOR_STAFF', extraRoles: [] },
    transferId: send.transfer.id,
    quantityReceived: 2,
    confirmMutationId: `${stamp}-confirm`,
  });
  const floorLot = await prisma.inventoryLot.findFirst({
    where: {
      productId: product.id,
      location: InventoryLocation.Retail_Floor,
      department: Department.PRODUCE,
    },
  });
  assert.equal(floorLot?.expirationDate?.toISOString(), expiredOn.toISOString());
});

test('pending send reserves production for other moves', {
  skip: !hasDb,
}, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }
  const stamp = `pdt-pend-${Date.now()}`;
  const product = await seedProductionProduct({ stamp, qty: 8 });
  t.after(async () => {
    await prisma.productionDepartmentTransfer.deleteMany({ where: { productId: product.id } });
    await prisma.inventoryTransaction.deleteMany({ where: { productId: product.id } });
    await prisma.inventoryLot.deleteMany({ where: { productId: product.id } });
    await prisma.product.delete({ where: { id: product.id } }).catch(() => undefined);
  });
  await sendProductionDepartmentTransfer({
    actor: { id: 'chef-1', role: 'DELI_CHEF', extraRoles: [] },
    productId: product.id,
    destinationDepartment: Department.PRODUCE,
    quantity: 5,
    clientMutationId: `${stamp}-send`,
  });
  invalidateInventoryCaches();
  await assert.rejects(
    () => moveProductionToFloor(product.id, `staff-${stamp}`, 4),
    (err: unknown) => err instanceof InventoryLedgerError && err.statusCode === 409
  );
  await assert.rejects(
    () => moveProductionToWaste(product.id, `staff-${stamp}`, 4),
    (err: unknown) => err instanceof InventoryLedgerError && err.statusCode === 409
  );
  const moved = await moveProductionToFloor(product.id, `staff-${stamp}`, 3);
  assert.equal(moved.units, 3);
});

test('production department transfer role matrix and production tab access', () => {
  assert.doesNotThrow(() =>
    assertCanSendProductionDepartmentTransfer({ role: 'PRODUCTION_STAFF', extraRoles: [] })
  );
  for (const role of ['INVENTORY_MANAGER', 'STORE_MANAGER', 'RECEIVING_CLERK', 'FLOOR_STAFF'] as const) {
    assert.doesNotThrow(() => assertCanConfirmProductionDepartmentTransfer({ role, extraRoles: [] }));
  }
  const chefTabs = subInventoryTabsForRole('DELI_CHEF');
  const prodTabs = subInventoryTabsForRole('PRODUCTION_STAFF');
  assert.ok(chefTabs.includes('production_output'));
  assert.ok(prodTabs.includes('production_output'));
});