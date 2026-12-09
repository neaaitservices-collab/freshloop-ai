import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { InventoryLocation, TransactionType } from '@prisma/client';
import { getCurrentStock, prisma } from '@/lib/domains/inventory/ledger';
import {
  executeManufacturingBatch,
  manufacturingBatchReferenceId,
} from '@/lib/domains/manufacturing/executeBatch';
import {
  ProductionBatchStateError,
  confirmProductionBatch,
  startProductionBatch,
  voidProductionBatch,
} from '@/lib/domains/manufacturing/productionBatchLifecycle';
import { canRunDbIntegrationTests } from '@/lib/testing/databaseTestGuard';

const hasDb = canRunDbIntegrationTests();
const TX_CONSUME = 'Production_Consume' as TransactionType;
const TX_OUTPUT = 'Production_Output' as TransactionType;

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

async function seedFifoBatch(stamp: string) {
  const ingredient = await prisma.product.create({
    data: {
      name: `Fifo Ing ${stamp}`,
      department: 'PRODUCE',
      standardCost: 1,
      retailPrice: 4,
      shelfLifeDays: 5,
      unitType: 'UNIT',
    },
  });
  const output = await prisma.product.create({
    data: {
      name: `Fifo Out ${stamp}`,
      department: 'DELI_KITCHEN',
      standardCost: 1,
      retailPrice: 10,
      shelfLifeDays: 3,
      unitType: 'UNIT',
      isManufactured: true,
    },
  });
  const recipe = await prisma.recipe.create({
    data: {
      name: `Fifo Recipe ${stamp}`,
      outputProductId: output.id,
      yieldPortions: 2,
      targetRetailPrice: 10,
      laborHours: 0,
      packagingCostPerUnit: 0,
      instructions: '',
      bomLines: {
        create: {
          ingredientProductId: ingredient.id,
          quantityRequired: 2,
          unit: 'UNIT',
          allowVariance: true,
        },
      },
    },
  });
  await prisma.inventoryLot.createMany({
    data: [
      {
        productId: ingredient.id,
        location: InventoryLocation.Kitchen_Prep,
        qtyRemaining: 1,
        unitCostAtTime: 2,
      },
      {
        productId: ingredient.id,
        location: InventoryLocation.Kitchen_Prep,
        qtyRemaining: 1,
        unitCostAtTime: 4,
      },
    ],
  });
  await prisma.inventoryTransaction.createMany({
    data: [
      {
        productId: ingredient.id,
        staffId: 'fifo-staff',
        qtyChange: 1,
        transactionType: 'Receive',
        fromLocation: InventoryLocation.External_Vendor,
        toLocation: InventoryLocation.Kitchen_Prep,
        unitCostAtTime: 2,
        referenceId: `FIFO-A-${stamp}`,
      },
      {
        productId: ingredient.id,
        staffId: 'fifo-staff',
        qtyChange: 1,
        transactionType: 'Receive',
        fromLocation: InventoryLocation.External_Vendor,
        toLocation: InventoryLocation.Kitchen_Prep,
        unitCostAtTime: 4,
        referenceId: `FIFO-B-${stamp}`,
      },
    ],
  });
  return { ingredient, output, recipe };
}

async function teardown(
  seeded: Awaited<ReturnType<typeof seedFifoBatch>>,
  operationIds: string[],
  referenceIds: string[]
) {
  const productIds = [seeded.ingredient.id, seeded.output.id];
  await prisma.manufacturingOperation.deleteMany({ where: { id: { in: operationIds } } });
  await prisma.inventoryLot.deleteMany({ where: { productId: { in: productIds } } });
  await prisma.inventoryTransaction.deleteMany({
    where: {
      OR: [{ productId: { in: productIds } }, { referenceId: { in: referenceIds } }],
    },
  });
  await prisma.recipeBOM.deleteMany({ where: { recipeId: seeded.recipe.id } });
  await prisma.recipe.delete({ where: { id: seeded.recipe.id } });
  await prisma.product.deleteMany({ where: { id: { in: productIds } } });
}

function ledgerCostSum(
  rows: Array<{ qtyChange: number; unitCostAtTime: number }>
): number {
  return Number(
    rows.reduce((sum, row) => sum + Math.abs(row.qtyChange) * row.unitCostAtTime, 0).toFixed(4)
  );
}

test('posted batch uses Production_Consume and Production_Output with matching costs', {
  skip: !hasDb,
}, async (t) => {
  if (!(await connectOrSkip(t))) return;
  const stamp = `fifo-cost-${Date.now()}`;
  const seeded = await seedFifoBatch(stamp);
  const operationId = randomUUID();
  const referenceId = manufacturingBatchReferenceId(operationId);
  t.after(() => teardown(seeded, [operationId], [referenceId, `${referenceId}-VOID`]));

  await startProductionBatch({
    operationId,
    recipeId: seeded.recipe.id,
    staffId: 'fifo-staff',
  });
  await confirmProductionBatch({
    operationId,
    staffId: 'fifo-staff',
    payload: { recipe_id: seeded.recipe.id, batch_output: 2 },
  });
  const outcome = await executeManufacturingBatch({
    operationId,
    staffId: 'fifo-staff',
    staffRole: 'DELI_CHEF',
    recipeId: seeded.recipe.id,
    batchOutput: 2,
    enforceStockCheck: true,
  });

  const rows = await prisma.inventoryTransaction.findMany({
    where: { referenceId },
  });
  const consume = rows.filter((r) => r.transactionType === TX_CONSUME);
  const output = rows.filter((r) => r.transactionType === TX_OUTPUT);
  assert.equal(consume.length, 1);
  assert.equal(output.length, 1);
  assert.equal(consume[0]?.qtyChange, -2);
  const consumeCost = ledgerCostSum(consume);
  assert.equal(consumeCost, 6);
  assert.equal(output[0]?.unitCostAtTime, 3);
  assert.equal(outcome.result.total_batch_cost, 6);
  assert.equal(outcome.result.unit_output_cost, 3);
});

test('void reverses consume and output ledger rows', { skip: !hasDb }, async (t) => {
  if (!(await connectOrSkip(t))) return;
  const stamp = `void-${Date.now()}`;
  const seeded = await seedFifoBatch(stamp);
  const operationId = randomUUID();
  const referenceId = manufacturingBatchReferenceId(operationId);
  t.after(() => teardown(seeded, [operationId], [referenceId, `${referenceId}-VOID`]));

  const posted = await executeManufacturingBatch({
    operationId,
    staffId: 'fifo-staff',
    staffRole: 'DELI_CHEF',
    recipeId: seeded.recipe.id,
    batchOutput: 2,
    enforceStockCheck: true,
  });
  assert.equal(posted.idempotent, false);

  const prepBefore = await getCurrentStock(seeded.ingredient.id, InventoryLocation.Kitchen_Prep);
  const deliBefore = await getCurrentStock(seeded.output.id, InventoryLocation.Deli_Grab_N_Go);
  assert.equal(prepBefore, 0);
  assert.equal(deliBefore, 2);

  await voidProductionBatch(operationId, 'fifo-staff');

  const voidRef = `${referenceId}-VOID`;
  const voidRows = await prisma.inventoryTransaction.findMany({ where: { referenceId: voidRef } });
  assert.equal(voidRows.length, 2);
  assert.equal(
    await getCurrentStock(seeded.ingredient.id, InventoryLocation.Kitchen_Prep),
    2
  );
  assert.equal(await getCurrentStock(seeded.output.id, InventoryLocation.Deli_Grab_N_Go), 0);

  const op = await prisma.manufacturingOperation.findUnique({ where: { id: operationId } });
  assert.equal(op?.status, 'void');
});

test('repeat void is a no-op', { skip: !hasDb }, async (t) => {
  if (!(await connectOrSkip(t))) return;
  const stamp = `void-noop-${Date.now()}`;
  const seeded = await seedFifoBatch(stamp);
  const operationId = randomUUID();
  const referenceId = manufacturingBatchReferenceId(operationId);
  t.after(() => teardown(seeded, [operationId], [referenceId, `${referenceId}-VOID`]));

  await executeManufacturingBatch({
    operationId,
    staffId: 'fifo-staff',
    staffRole: 'DELI_CHEF',
    recipeId: seeded.recipe.id,
    batchOutput: 2,
    enforceStockCheck: true,
  });
  await voidProductionBatch(operationId, 'fifo-staff');
  await voidProductionBatch(operationId, 'fifo-staff');

  assert.equal(
    await prisma.inventoryTransaction.count({ where: { referenceId: `${referenceId}-VOID` } }),
    2
  );
});

test('concurrent manufacturing posts write one batch', { skip: !hasDb }, async (t) => {
  if (!(await connectOrSkip(t))) return;
  const stamp = `mfg-conc-${Date.now()}`;
  const seeded = await seedFifoBatch(stamp);
  const operationId = randomUUID();
  const referenceId = manufacturingBatchReferenceId(operationId);
  t.after(() => teardown(seeded, [operationId], [referenceId]));

  await startProductionBatch({
    operationId,
    recipeId: seeded.recipe.id,
    staffId: 'fifo-staff',
  });
  await confirmProductionBatch({
    operationId,
    staffId: 'fifo-staff',
    payload: { recipe_id: seeded.recipe.id, batch_output: 2 },
  });

  const results = await Promise.all([
    executeManufacturingBatch({
      operationId,
      staffId: 'fifo-staff',
      staffRole: 'DELI_CHEF',
      recipeId: seeded.recipe.id,
      batchOutput: 2,
      enforceStockCheck: true,
    }),
    executeManufacturingBatch({
      operationId,
      staffId: 'fifo-staff',
      staffRole: 'DELI_CHEF',
      recipeId: seeded.recipe.id,
      batchOutput: 2,
      enforceStockCheck: true,
    }),
  ]);

  const posted = results.filter((row) => !row.idempotent);
  const replayed = results.filter((row) => row.idempotent);
  assert.equal(posted.length, 1);
  assert.equal(replayed.length, 1);
  assert.equal(
    await prisma.inventoryTransaction.count({ where: { referenceId } }),
    2
  );
});

test('concurrent void calls apply one reversal set', { skip: !hasDb }, async (t) => {
  if (!(await connectOrSkip(t))) return;
  const stamp = `void-conc-${Date.now()}`;
  const seeded = await seedFifoBatch(stamp);
  const operationId = randomUUID();
  const referenceId = manufacturingBatchReferenceId(operationId);
  const voidRef = `${referenceId}-VOID`;
  t.after(() => teardown(seeded, [operationId], [referenceId, voidRef]));

  await executeManufacturingBatch({
    operationId,
    staffId: 'fifo-staff',
    staffRole: 'DELI_CHEF',
    recipeId: seeded.recipe.id,
    batchOutput: 2,
    enforceStockCheck: true,
  });

  await Promise.all([
    voidProductionBatch(operationId, 'fifo-staff'),
    voidProductionBatch(operationId, 'fifo-staff'),
  ]);

  assert.equal(await prisma.inventoryTransaction.count({ where: { referenceId: voidRef } }), 2);
});

function postConfirmedOperation(operationId: string) {
  return executeManufacturingBatch({
    operationId,
    staffId: 'fifo-staff',
    staffRole: 'DELI_CHEF',
  });
}

function assertYieldSnapshot(row: {
  qtyCases: unknown;
  snapshotPackSize: unknown;
  snapshotPackUnit: string | null;
  snapshotYieldMultiplier: unknown;
  snapshotSplitFactor: unknown;
  snapshotSellablePerCase: unknown;
}) {
  assert.ok(row.qtyCases != null);
  assert.ok(row.snapshotPackSize != null);
  assert.ok(row.snapshotPackUnit);
  assert.equal(Number(row.snapshotYieldMultiplier) > 0, true);
  assert.ok(row.snapshotSplitFactor != null);
  assert.ok(row.snapshotSellablePerCase != null);
}

test('confirmed batch posts from a later request that only has the operation id', {
  skip: !hasDb,
}, async (t) => {
  if (!(await connectOrSkip(t))) return;
  const stamp = `reload-post-${Date.now()}`;
  const seeded = await seedFifoBatch(stamp);
  const operationId = randomUUID();
  const referenceId = manufacturingBatchReferenceId(operationId);
  t.after(() => teardown(seeded, [operationId], [referenceId]));

  await startProductionBatch({
    operationId,
    recipeId: seeded.recipe.id,
    staffId: 'fifo-staff',
  });
  await confirmProductionBatch({
    operationId,
    staffId: 'fifo-staff',
    payload: { recipe_id: seeded.recipe.id, batch_output: 2 },
  });

  const outcome = await postConfirmedOperation(operationId);
  assert.equal(outcome.idempotent, false);
  assert.equal(outcome.result.batch_reference_id, referenceId);
  assert.equal(outcome.result.actual_batch_output, 2);

  const rows = await prisma.inventoryTransaction.findMany({ where: { referenceId } });
  const consume = rows.filter((row) => row.transactionType === TX_CONSUME);
  const output = rows.filter((row) => row.transactionType === TX_OUTPUT);
  assert.equal(rows.length, 2);
  assert.equal(consume.length, 1);
  assert.equal(output.length, 1);
  assert.equal(consume[0]?.qtyChange, -2);
  assert.equal(output[0]?.qtyChange, 2);
  assert.equal(ledgerCostSum(consume), 6);
  assert.equal(Number(((output[0]?.qtyChange ?? 0) * (output[0]?.unitCostAtTime ?? 0)).toFixed(4)), 6);
  if (consume[0]) assertYieldSnapshot(consume[0]);
  if (output[0]) assertYieldSnapshot(output[0]);
  assert.equal(
    await prisma.manufacturingOperation.count({ where: { id: operationId } }),
    1
  );
  const op = await prisma.manufacturingOperation.findUnique({ where: { id: operationId } });
  assert.equal(op?.status, 'posted');
});

test('concurrent and repeated posts of one confirmed batch write a single ledger set', {
  skip: !hasDb,
}, async (t) => {
  if (!(await connectOrSkip(t))) return;
  const stamp = `reload-conc-${Date.now()}`;
  const seeded = await seedFifoBatch(stamp);
  const operationId = randomUUID();
  const referenceId = manufacturingBatchReferenceId(operationId);
  t.after(() => teardown(seeded, [operationId], [referenceId]));

  await startProductionBatch({
    operationId,
    recipeId: seeded.recipe.id,
    staffId: 'fifo-staff',
  });
  await confirmProductionBatch({
    operationId,
    staffId: 'fifo-staff',
    payload: { recipe_id: seeded.recipe.id, batch_output: 2 },
  });

  const results = await Promise.all([
    postConfirmedOperation(operationId),
    postConfirmedOperation(operationId),
  ]);
  const posted = results.filter((row) => !row.idempotent);
  const replayed = results.filter((row) => row.idempotent);
  assert.equal(posted.length, 1);
  assert.equal(replayed.length, 1);
  assert.equal(replayed[0]?.result.batch_reference_id, posted[0]?.result.batch_reference_id);
  assert.equal(
    replayed[0]?.result.output_transaction.id,
    posted[0]?.result.output_transaction.id
  );

  const repeat = await postConfirmedOperation(operationId);
  assert.equal(repeat.idempotent, true);
  assert.equal(repeat.result.output_transaction.id, posted[0]?.result.output_transaction.id);
  assert.equal(await prisma.inventoryTransaction.count({ where: { referenceId } }), 2);
  assert.equal(await prisma.manufacturingOperation.count({ where: { id: operationId } }), 1);
  assert.equal(
    await prisma.manufacturingOperation.count({ where: { batchReferenceId: referenceId } }),
    1
  );
});

test('cancel of an unposted batch writes no ledger rows and blocks a later post', {
  skip: !hasDb,
}, async (t) => {
  if (!(await connectOrSkip(t))) return;
  const stamp = `cancel-unposted-${Date.now()}`;
  const seeded = await seedFifoBatch(stamp);
  const operationId = randomUUID();
  const referenceId = manufacturingBatchReferenceId(operationId);
  t.after(() => teardown(seeded, [operationId], [referenceId, `${referenceId}-VOID`]));

  await startProductionBatch({
    operationId,
    recipeId: seeded.recipe.id,
    staffId: 'fifo-staff',
  });
  await confirmProductionBatch({
    operationId,
    staffId: 'fifo-staff',
    payload: { recipe_id: seeded.recipe.id, batch_output: 2 },
  });

  await voidProductionBatch(operationId, 'fifo-staff');
  await voidProductionBatch(operationId, 'fifo-staff');

  assert.equal(await prisma.inventoryTransaction.count({ where: { referenceId } }), 0);
  assert.equal(
    await prisma.inventoryTransaction.count({ where: { referenceId: `${referenceId}-VOID` } }),
    0
  );
  const op = await prisma.manufacturingOperation.findUnique({ where: { id: operationId } });
  assert.equal(op?.status, 'void');
  assert.equal(await getCurrentStock(seeded.ingredient.id, InventoryLocation.Kitchen_Prep), 2);

  await assert.rejects(postConfirmedOperation(operationId), (error: unknown) => {
    assert.ok(error instanceof ProductionBatchStateError);
    assert.equal(error.code, 'BATCH_VOID');
    return true;
  });
  assert.equal(await prisma.inventoryTransaction.count({ where: { referenceId } }), 0);
});

test('confirming a posted batch returns 409 and leaves the status posted', {
  skip: !hasDb,
}, async (t) => {
  if (!(await connectOrSkip(t))) return;
  const stamp = `confirm-posted-${Date.now()}`;
  const seeded = await seedFifoBatch(stamp);
  const operationId = randomUUID();
  const referenceId = manufacturingBatchReferenceId(operationId);
  t.after(() => teardown(seeded, [operationId], [referenceId]));

  await executeManufacturingBatch({
    operationId,
    staffId: 'fifo-staff',
    staffRole: 'DELI_CHEF',
    recipeId: seeded.recipe.id,
    batchOutput: 2,
    enforceStockCheck: true,
  });

  await assert.rejects(
    confirmProductionBatch({
      operationId,
      staffId: 'fifo-staff',
      payload: { recipe_id: seeded.recipe.id, batch_output: 2 },
    }),
    (error: unknown) => {
      assert.ok(error instanceof ProductionBatchStateError);
      assert.equal(error.statusCode, 409);
      assert.equal(error.code, 'BATCH_LOCKED');
      return true;
    }
  );

  const op = await prisma.manufacturingOperation.findUnique({ where: { id: operationId } });
  assert.equal(op?.status, 'posted');
  assert.equal(await prisma.inventoryTransaction.count({ where: { referenceId } }), 2);
});

type ConfirmRaceOutcome =
  | { failed: true; error: unknown }
  | { failed: false };

test('a confirm blocked behind a post cannot reopen the batch', {
  skip: !hasDb,
}, async (t) => {
  if (!(await connectOrSkip(t))) return;
  const stamp = `confirm-block-${Date.now()}`;
  const seeded = await seedFifoBatch(stamp);
  const operationId = randomUUID();
  const referenceId = manufacturingBatchReferenceId(operationId);
  t.after(() => teardown(seeded, [operationId], [referenceId]));

  await startProductionBatch({
    operationId,
    recipeId: seeded.recipe.id,
    staffId: 'fifo-staff',
  });
  await confirmProductionBatch({
    operationId,
    staffId: 'fifo-staff',
    payload: { recipe_id: seeded.recipe.id, batch_output: 2 },
  });

  const started: { pending: Promise<ConfirmRaceOutcome> | null } = { pending: null };
  let transactionError: unknown = null;
  try {
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT id FROM manufacturing_operations WHERE id = ${operationId} FOR UPDATE
      `;
      started.pending = confirmProductionBatch({
        operationId,
        staffId: 'fifo-staff',
        payload: { recipe_id: seeded.recipe.id, batch_output: 2 },
      }).then(
        () => ({ failed: false as const }),
        (error: unknown) => ({ failed: true as const, error })
      );
      const deadline = Date.now() + 8_000;
      let blocked = false;
      while (Date.now() < deadline) {
        const rows = await tx.$queryRaw<Array<{ n: number }>>`
          SELECT COUNT(*)::int AS n
          FROM pg_stat_activity
          WHERE datname = current_database()
            AND pid <> pg_backend_pid()
            AND pg_backend_pid() = ANY (pg_blocking_pids(pid))
        `;
        if (Number(rows[0]?.n ?? 0) > 0) {
          blocked = true;
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      assert.equal(blocked, true);
      await tx.manufacturingOperation.update({
        where: { id: operationId },
        data: { status: 'posted' },
      });
    }, { timeout: 20_000 });
  } catch (error) {
    transactionError = error;
  }

  const pending = started.pending;
  if (!pending) {
    if (transactionError) throw transactionError;
    throw new Error('Confirm did not start.');
  }
  const outcome = await pending;
  if (transactionError) throw transactionError;
  if (!outcome.failed) {
    throw new Error('Confirm reopened the batch.');
  }
  assert.ok(outcome.error instanceof ProductionBatchStateError);
  assert.equal(outcome.error.statusCode, 409);
  const op = await prisma.manufacturingOperation.findUnique({ where: { id: operationId } });
  assert.equal(op?.status, 'posted');
});

test('a confirm racing a post leaves one posted ledger set', {
  skip: !hasDb,
}, async (t) => {
  if (!(await connectOrSkip(t))) return;
  const stamp = `confirm-vs-post-${Date.now()}`;
  const seeded = await seedFifoBatch(stamp);
  const operationId = randomUUID();
  const referenceId = manufacturingBatchReferenceId(operationId);
  t.after(() => teardown(seeded, [operationId], [referenceId]));

  await startProductionBatch({
    operationId,
    recipeId: seeded.recipe.id,
    staffId: 'fifo-staff',
  });
  await confirmProductionBatch({
    operationId,
    staffId: 'fifo-staff',
    payload: { recipe_id: seeded.recipe.id, batch_output: 2 },
  });

  const [confirmed, posted] = await Promise.allSettled([
    confirmProductionBatch({
      operationId,
      staffId: 'fifo-staff',
      payload: { recipe_id: seeded.recipe.id, batch_output: 2 },
    }),
    postConfirmedOperation(operationId),
  ]);

  if (confirmed.status === 'rejected') {
    assert.ok(confirmed.reason instanceof ProductionBatchStateError);
    assert.equal(confirmed.reason.statusCode, 409);
  }
  assert.equal(posted.status, 'fulfilled');
  const op = await prisma.manufacturingOperation.findUnique({ where: { id: operationId } });
  assert.equal(op?.status, 'posted');
  assert.equal(await prisma.inventoryTransaction.count({ where: { referenceId } }), 2);
});