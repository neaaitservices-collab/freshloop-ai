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
  confirmProductionDepartmentTransfer,
  sendProductionDepartmentTransfer,
} from '@/lib/domains/inventory/productionDepartmentTransfers';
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