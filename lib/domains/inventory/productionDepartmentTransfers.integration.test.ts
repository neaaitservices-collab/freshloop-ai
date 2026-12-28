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
  sendProductionDepartmentTransfer,
} from '@/lib/domains/inventory/productionDepartmentTransfers';
import { InventoryLedgerError } from '@/lib/domains/inventory/ledger';
import { getStockLevel } from '@/lib/domains/inventory/stock';
import { canRunDbIntegrationTests } from '@/lib/testing/databaseTestGuard';

const hasDb = canRunDbIntegrationTests();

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