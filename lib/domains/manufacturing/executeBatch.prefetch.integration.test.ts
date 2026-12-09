import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { InventoryLocation } from '@prisma/client';
import {
  getMovingAverageCost,
  getMovingAverageCostMap,
  prisma,
} from '@/lib/domains/inventory/ledger';
import {
  fifoOpenLotReadCount,
  resetFifoOpenLotReads,
} from '@/lib/domains/inventory/lots';
import {
  executeManufacturingBatch,
  manufacturingBatchReferenceId,
} from '@/lib/domains/manufacturing/executeBatch';
import { ProductionBatchStateError } from '@/lib/domains/manufacturing/productionBatchLifecycle';
import { canRunDbIntegrationTests } from '@/lib/testing/databaseTestGuard';

const hasDb = canRunDbIntegrationTests();

async function connectOrSkip(t: { skip: (message?: string) => void }): Promise<boolean> {
  if (!hasDb) {
    t.skip('Database unreachable.');
    return false;
  }
  try {
    await prisma.$connect();
    return true;
  } catch {
    t.skip('Database unreachable.');
    return false;
  }
}

test('batch moving average matches per-line moving average', { skip: !hasDb }, async (t) => {
  if (!(await connectOrSkip(t))) return;
  const stamp = `mac-batch-${Date.now()}`;
  const received = await prisma.product.create({
    data: {
      name: `MAC Receive ${stamp}`,
      department: 'PRODUCE',
      standardCost: 9,
      retailPrice: 12,
      unitType: 'UNIT',
    },
  });
  const inflowOnly = await prisma.product.create({
    data: {
      name: `MAC Inflow ${stamp}`,
      department: 'PRODUCE',
      standardCost: 8,
      retailPrice: 10,
      unitType: 'UNIT',
    },
  });
  const standardOnly = await prisma.product.create({
    data: {
      name: `MAC Standard ${stamp}`,
      department: 'PRODUCE',
      standardCost: 1.5,
      retailPrice: 4,
      unitType: 'UNIT',
    },
  });
  const ids = [received.id, inflowOnly.id, standardOnly.id];
  t.after(async () => {
    await prisma.inventoryTransaction.deleteMany({ where: { productId: { in: ids } } });
    await prisma.product.deleteMany({ where: { id: { in: ids } } });
  });

  await prisma.inventoryTransaction.createMany({
    data: [
      {
        productId: received.id,
        staffId: `mac-${stamp}`,
        qtyChange: 4,
        transactionType: 'Receive',
        fromLocation: InventoryLocation.External_Vendor,
        toLocation: InventoryLocation.Kitchen_Prep,
        unitCostAtTime: 1,
        timestamp: new Date('2026-01-01T00:00:00.000Z'),
      },
      {
        productId: received.id,
        staffId: `mac-${stamp}`,
        qtyChange: 6,
        transactionType: 'Receive',
        fromLocation: InventoryLocation.External_Vendor,
        toLocation: InventoryLocation.Kitchen_Prep,
        unitCostAtTime: 3,
        timestamp: new Date('2026-02-01T00:00:00.000Z'),
      },
      {
        productId: inflowOnly.id,
        staffId: `mac-${stamp}`,
        qtyChange: 5,
        transactionType: 'Production_Output',
        fromLocation: InventoryLocation.Kitchen_Prep,
        toLocation: InventoryLocation.Deli_Grab_N_Go,
        unitCostAtTime: 2.5,
        timestamp: new Date('2026-03-01T00:00:00.000Z'),
      },
    ],
  });

  const mapped = await getMovingAverageCostMap(ids, prisma, {
    includePositiveInflowFallback: true,
  });
  assert.equal(mapped.get(received.id), await getMovingAverageCost(received.id));
  assert.equal(mapped.get(inflowOnly.id), await getMovingAverageCost(inflowOnly.id));
  assert.equal(mapped.get(standardOnly.id), await getMovingAverageCost(standardOnly.id));
  assert.equal(mapped.get(received.id), 2.2);
  assert.equal(mapped.get(inflowOnly.id), 2.5);
  assert.equal(mapped.get(standardOnly.id), 1.5);
});

test('one lot prefetch keeps FIFO costs, ledger rows, and 409 guards', { skip: !hasDb }, async (t) => {
  if (!(await connectOrSkip(t))) return;
  const stamp = `fifo-batch-${Date.now()}`;
  const early = new Date('2026-05-01T00:00:00.000Z');
  const late = new Date('2026-12-01T00:00:00.000Z');
  const first = await prisma.product.create({
    data: {
      name: `FIFO A ${stamp}`,
      department: 'PRODUCE',
      standardCost: 9,
      retailPrice: 12,
      unitType: 'UNIT',
      casePackSize: 1,
    },
  });
  const second = await prisma.product.create({
    data: {
      name: `FIFO B ${stamp}`,
      department: 'PRODUCE',
      standardCost: 8,
      retailPrice: 10,
      unitType: 'UNIT',
      casePackSize: 1,
    },
  });
  const output = await prisma.product.create({
    data: {
      name: `FIFO Out ${stamp}`,
      department: 'DELI_KITCHEN',
      standardCost: 1,
      retailPrice: 20,
      unitType: 'UNIT',
      casePackSize: 1,
      isManufactured: true,
    },
  });
  const recipe = await prisma.recipe.create({
    data: {
      name: `FIFO Recipe ${stamp}`,
      outputProductId: output.id,
      yieldPortions: 4,
      targetRetailPrice: 20,
      laborHours: 1,
      laborRate: 10,
      packagingCostPerUnit: 0.5,
      instructions: '',
      bomLines: {
        create: [
          {
            ingredientProductId: first.id,
            quantityRequired: 2,
            unit: 'UNIT',
            allowVariance: true,
          },
          {
            ingredientProductId: second.id,
            quantityRequired: 1,
            unit: 'UNIT',
            allowVariance: true,
          },
        ],
      },
    },
  });
  const productIds = [first.id, second.id, output.id];
  const operationId = randomUUID();
  const draftId = randomUUID();
  const voidId = randomUUID();
  t.after(async () => {
    await prisma.manufacturingOperation.deleteMany({
      where: { id: { in: [operationId, draftId, voidId] } },
    });
    await prisma.inventoryLot.deleteMany({ where: { productId: { in: productIds } } });
    await prisma.inventoryTransaction.deleteMany({ where: { productId: { in: productIds } } });
    await prisma.recipeBOM.deleteMany({ where: { recipeId: recipe.id } });
    await prisma.recipe.delete({ where: { id: recipe.id } });
    await prisma.product.deleteMany({ where: { id: { in: productIds } } });
  });

  await prisma.inventoryTransaction.createMany({
    data: [
      {
        productId: first.id,
        staffId: `fifo-${stamp}`,
        qtyChange: 10,
        transactionType: 'Receive',
        fromLocation: InventoryLocation.External_Vendor,
        toLocation: InventoryLocation.Kitchen_Prep,
        unitCostAtTime: 1,
        timestamp: new Date('2026-01-02T00:00:00.000Z'),
      },
      {
        productId: second.id,
        staffId: `fifo-${stamp}`,
        qtyChange: 8,
        transactionType: 'Receive',
        fromLocation: InventoryLocation.External_Vendor,
        toLocation: InventoryLocation.Kitchen_Prep,
        unitCostAtTime: 2.5,
        timestamp: new Date('2026-01-03T00:00:00.000Z'),
      },
    ],
  });
  await prisma.inventoryLot.createMany({
    data: [
      {
        productId: first.id,
        location: InventoryLocation.Kitchen_Prep,
        qtyRemaining: 3,
        unitCostAtTime: 1.5,
        expirationDate: early,
        receivedAt: new Date('2026-01-01T00:00:00.000Z'),
      },
      {
        productId: first.id,
        location: InventoryLocation.Kitchen_Prep,
        qtyRemaining: 7,
        unitCostAtTime: 4,
        expirationDate: late,
        receivedAt: new Date('2026-02-01T00:00:00.000Z'),
      },
      {
        productId: second.id,
        location: InventoryLocation.Kitchen_Prep,
        qtyRemaining: 8,
        unitCostAtTime: 2.5,
        expirationDate: late,
        receivedAt: new Date('2026-01-03T00:00:00.000Z'),
      },
    ],
  });

  await prisma.manufacturingOperation.create({
    data: {
      id: draftId,
      payloadHash: `draft-${stamp}`,
      batchReferenceId: `draft-ref-${stamp}`,
      response: { pending: true },
      status: 'draft',
      staffId: 'test-staff',
    },
  });
  await assert.rejects(
    () =>
      executeManufacturingBatch({
        operationId: draftId,
        staffId: 'test-staff',
        staffRole: 'DELI_CHEF',
        recipeId: recipe.id,
        batchOutput: 4,
        enforceStockCheck: true,
      }),
    (error: unknown) => {
      assert.ok(error instanceof ProductionBatchStateError);
      assert.equal(error.statusCode, 409);
      assert.equal(error.code, 'BATCH_NOT_CONFIRMED');
      return true;
    }
  );

  await prisma.manufacturingOperation.create({
    data: {
      id: voidId,
      payloadHash: `void-${stamp}`,
      batchReferenceId: `void-ref-${stamp}`,
      response: { pending: true },
      status: 'void',
      staffId: 'test-staff',
    },
  });
  await assert.rejects(
    () =>
      executeManufacturingBatch({
        operationId: voidId,
        staffId: 'test-staff',
        staffRole: 'DELI_CHEF',
        recipeId: recipe.id,
        batchOutput: 4,
        enforceStockCheck: true,
      }),
    (error: unknown) => {
      assert.ok(error instanceof ProductionBatchStateError);
      assert.equal(error.statusCode, 409);
      assert.equal(error.code, 'BATCH_VOID');
      return true;
    }
  );

  resetFifoOpenLotReads();
  const posted = await executeManufacturingBatch({
    operationId,
    staffId: 'test-staff',
    staffRole: 'DELI_CHEF',
    recipeId: recipe.id,
    batchOutput: 4,
    enforceStockCheck: true,
  });
  assert.equal(fifoOpenLotReadCount(), 1);
  assert.equal(posted.idempotent, false);
  assert.equal(posted.result.unit_output_cost, 4.375);
  assert.equal(posted.result.total_batch_cost, 17.5);

  const referenceId = manufacturingBatchReferenceId(operationId);
  const ledger = await prisma.inventoryTransaction.findMany({
    where: { referenceId },
    orderBy: { productId: 'asc' },
  });
  assert.equal(ledger.length, 3);
  const consume = ledger.filter((row) => row.transactionType === 'Production_Consume');
  const outputRows = ledger.filter((row) => row.transactionType === 'Production_Output');
  assert.equal(consume.length, 2);
  assert.equal(outputRows.length, 1);
  const firstConsume = consume.find((row) => row.productId === first.id);
  const secondConsume = consume.find((row) => row.productId === second.id);
  assert.ok(firstConsume && secondConsume && outputRows[0]);
  assert.equal(firstConsume.qtyChange, -2);
  assert.equal(firstConsume.unitCostAtTime, 1.5);
  assert.equal(firstConsume.fromLocation, InventoryLocation.Kitchen_Prep);
  assert.equal(firstConsume.toLocation, InventoryLocation.Kitchen_Prep);
  assert.equal(secondConsume.qtyChange, -1);
  assert.equal(secondConsume.unitCostAtTime, 2.5);
  assert.equal(outputRows[0].qtyChange, 4);
  assert.equal(outputRows[0].unitCostAtTime, 4.375);
  assert.equal(outputRows[0].toLocation, InventoryLocation.Deli_Grab_N_Go);

  const firstLots = await prisma.inventoryLot.findMany({
    where: { productId: first.id },
    orderBy: { expirationDate: 'asc' },
  });
  assert.equal(firstLots[0]?.qtyRemaining, 1);
  assert.equal(firstLots[1]?.qtyRemaining, 7);
  const secondLot = await prisma.inventoryLot.findFirst({ where: { productId: second.id } });
  assert.equal(secondLot?.qtyRemaining, 7);
});
