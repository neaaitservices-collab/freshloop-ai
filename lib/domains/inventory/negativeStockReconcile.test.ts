import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  planBatchReceiptLotReconciliation,
  planNegativeSaleLotConsumption,
  planTransferLotReconciliation,
  reconcileArrivingLotQty,
} from '@/lib/domains/inventory/negativeStockReconcile';

test('planNegativeSaleLotConsumption: default guard — sufficient stock', () => {
  const r = planNegativeSaleLotConsumption({ available: 10, qty: 3, allowNegativeStock: false });
  assert.equal(r.canProceed, true);
  assert.equal(r.lotQtyToConsume, 3);
  assert.equal(r.resultingOnHand, 7);
});

test('planNegativeSaleLotConsumption: default guard — insufficient stock', () => {
  const r = planNegativeSaleLotConsumption({ available: 1, qty: 3, allowNegativeStock: false });
  assert.equal(r.canProceed, false);
  assert.equal(r.lotQtyToConsume, 0);
});

test('planNegativeSaleLotConsumption: allow negative with zero on-hand', () => {
  const r = planNegativeSaleLotConsumption({ available: 0, qty: 3, allowNegativeStock: true });
  assert.equal(r.canProceed, true);
  assert.equal(r.lotQtyToConsume, 0);
  assert.equal(r.resultingOnHand, -3);
});

test('planNegativeSaleLotConsumption: allow negative with partial stock', () => {
  const r = planNegativeSaleLotConsumption({ available: 2, qty: 5, allowNegativeStock: true });
  assert.equal(r.canProceed, true);
  assert.equal(r.lotQtyToConsume, 2);
  assert.equal(r.resultingOnHand, -3);
});

test('planNegativeSaleLotConsumption: allow negative from already-negative on-hand', () => {
  const r = planNegativeSaleLotConsumption({ available: -3, qty: 2, allowNegativeStock: true });
  assert.equal(r.canProceed, true);
  assert.equal(r.lotQtyToConsume, 0);
  assert.equal(r.resultingOnHand, -5);
});

test('planNegativeSaleLotConsumption: allow negative with sufficient stock', () => {
  const r = planNegativeSaleLotConsumption({ available: 10, qty: 3, allowNegativeStock: true });
  assert.equal(r.canProceed, true);
  assert.equal(r.lotQtyToConsume, 3);
  assert.equal(r.resultingOnHand, 7);
});

test('reconcileArrivingLotQty: no shortfall when prior on-hand is zero or positive', () => {
  for (const priorOnHand of [0, 5]) {
    const r = reconcileArrivingLotQty({ qtyArriving: 24, priorOnHand });
    assert.equal(r.shortfall, 0);
    assert.equal(r.absorbed, 0);
    assert.equal(r.qtyRemaining, 24);
  }
});

test('reconcileArrivingLotQty: full recovery', () => {
  const r = reconcileArrivingLotQty({ qtyArriving: 24, priorOnHand: -3 });
  assert.equal(r.shortfall, 3);
  assert.equal(r.absorbed, 3);
  assert.equal(r.qtyRemaining, 21);
});

test('reconcileArrivingLotQty: exact recovery', () => {
  const r = reconcileArrivingLotQty({ qtyArriving: 3, priorOnHand: -3 });
  assert.equal(r.shortfall, 3);
  assert.equal(r.absorbed, 3);
  assert.equal(r.qtyRemaining, 0);
});

test('reconcileArrivingLotQty: partial recovery', () => {
  const r = reconcileArrivingLotQty({ qtyArriving: 3, priorOnHand: -5 });
  assert.equal(r.shortfall, 5);
  assert.equal(r.absorbed, 3);
  assert.equal(r.qtyRemaining, 0);
});

test('reconcileArrivingLotQty: float precision', () => {
  const r = reconcileArrivingLotQty({ qtyArriving: 3.5, priorOnHand: -1.25 });
  assert.equal(r.absorbed, 1.25);
  assert.equal(r.qtyRemaining, 2.25);
});

test('planTransferLotReconciliation: multi-lot FIFO absorption', () => {
  const allocations = [
    { qty: 2, lotId: 'a', unitCost: 1, expirationDate: null as Date | null },
    { qty: 8, lotId: 'b', unitCost: 2, expirationDate: null as Date | null },
  ];
  const planned = planTransferLotReconciliation({ allocations, priorToOnHand: -3 });
  assert.equal(planned.length, 2);
  assert.equal(planned[0].absorbed, 2);
  assert.equal(planned[0].qtyRemaining, 0);
  assert.equal(planned[0].lotId, 'a');
  assert.equal(planned[1].absorbed, 1);
  assert.equal(planned[1].qtyRemaining, 7);
  assert.equal(planned[1].unitCost, 2);
});

test('planTransferLotReconciliation: non-negative destination', () => {
  const allocations = [{ qty: 4, lotId: 'x', unitCost: 1, expirationDate: null as Date | null }];
  const planned = planTransferLotReconciliation({ allocations, priorToOnHand: 4 });
  assert.equal(planned[0].absorbed, 0);
  assert.equal(planned[0].qtyRemaining, 4);
});

test('planBatchReceiptLotReconciliation: same product twice on one invoice', () => {
  const prior = new Map([['p1', -5], ['p2', 0]]);
  const planned = planBatchReceiptLotReconciliation(
    [
      { productId: 'p1', qtyArriving: 3 },
      { productId: 'p1', qtyArriving: 10 },
      { productId: 'p2', qtyArriving: 6 },
    ],
    prior
  );
  assert.equal(planned[0].absorbed, 3);
  assert.equal(planned[0].qtyRemaining, 0);
  assert.equal(planned[1].absorbed, 2);
  assert.equal(planned[1].qtyRemaining, 8);
  assert.equal(planned[2].absorbed, 0);
  assert.equal(planned[2].qtyRemaining, 6);
});

const root = process.cwd();

test('recordSale.ts wires planNegativeSaleLotConsumption and guarded consumeLotsFifo', () => {
  const src = fs.readFileSync(path.join(root, 'lib/domains/inventory/recordSale.ts'), 'utf8');
  assert.match(src, /planNegativeSaleLotConsumption/);
  assert.match(src, /allowNegativeStock/);
  assert.match(src, /salePlan\.lotQtyToConsume > 0\.0001/);
});

test('lots.ts wires priorOnHand and planTransferLotReconciliation', () => {
  const src = fs.readFileSync(path.join(root, 'lib/domains/inventory/lots.ts'), 'utf8');
  assert.match(src, /priorOnHand/);
  assert.match(src, /planTransferLotReconciliation/);
});

test('stock.ts reads priorOnHand before receive rows in three paths', () => {
  const src = fs.readFileSync(path.join(root, 'lib/domains/inventory/stock.ts'), 'utf8');
  const adminStart = src.indexOf('async function applyAdminShelfLocationDelta');
  const adminBlock = src.slice(adminStart, src.indexOf('const qty = Math.abs(delta)', adminStart));
  assert.match(adminBlock, /priorOnHand/);
  assert.match(adminBlock, /lockProductInventory/);

  const postReceiptLock =
    'await lockProductInventory(tx, product.id, InventoryLocation.Retail_Floor);';
  const postReceiptAt = src.indexOf(postReceiptLock);
  assert.ok(postReceiptAt > 0);
  assert.match(src.slice(postReceiptAt, postReceiptAt + 900), /priorOnHand/);

  const postProductLock = 'await lockProductInventory(tx, productId, toLocation);';
  const postProductAt = src.indexOf(postProductLock);
  assert.ok(postProductAt > 0);
  assert.match(src.slice(postProductAt, postProductAt + 900), /priorOnHand/);
});

test('invoiceReceiptBatch.ts calls planBatchReceiptLotReconciliation before createMany', () => {
  const src = fs.readFileSync(
    path.join(root, 'lib/domains/receiving/invoiceReceiptBatch.ts'),
    'utf8'
  );
  const planAt = src.indexOf('planBatchReceiptLotReconciliation');
  const createAt = src.indexOf('tx.inventoryLot.createMany');
  assert.ok(planAt > 0 && createAt > planAt);
});

test('POS paths pass allowNegativeStock; manual sales and CSV import do not', () => {
  const sync = fs.readFileSync(path.join(root, 'lib/domains/pos/syncSquare.ts'), 'utf8');
  const webhook = fs.readFileSync(path.join(root, 'app/api/pos/webhook/route.ts'), 'utf8');
  const salesRoute = fs.readFileSync(path.join(root, 'app/api/sales/route.ts'), 'utf8');
  const csv = fs.readFileSync(path.join(root, 'lib/domains/inventory/csvSalesImport.ts'), 'utf8');
  assert.match(sync, /allowNegativeStock:\s*true/);
  assert.match(webhook, /allowNegativeStock:\s*true/);
  assert.equal(salesRoute.includes('allowNegativeStock'), false);
  assert.equal(csv.includes('allowNegativeStock'), false);
});

test('remaining createLotOnReceive callers wire priorOnHand under lock', () => {
  const countApprove = fs.readFileSync(
    path.join(root, 'lib/domains/inventory/countSessions/countSessionApprove.ts'),
    'utf8'
  );
  const gainFn = countApprove.slice(
    countApprove.indexOf('export async function postCountGainPair'),
    countApprove.indexOf('export async function approveCountSession')
  );
  assert.match(gainFn, /lockProductInventory/);
  assert.match(gainFn, /getCurrentStock/);
  assert.match(gainFn, /priorOnHand/);
  assert.ok(gainFn.indexOf('priorOnHand') < gainFn.indexOf('createLotOnReceive'));

  const executeBatch = fs.readFileSync(
    path.join(root, 'lib/domains/manufacturing/executeBatch.ts'),
    'utf8'
  );
  assert.match(executeBatch, /lockProductInventory\(tx, recipeForBatch\.outputProductId, LOC_DELI\)/);
  assert.match(executeBatch, /priorDeliOnHand/);
  assert.match(executeBatch, /priorOnHand: priorDeliOnHand/);

  const ledger = fs.readFileSync(path.join(root, 'lib/domains/inventory/ledger.ts'), 'utf8');
  const mergeFn = ledger.slice(
    ledger.indexOf('export async function transferOnHandForCatalogMerge'),
    ledger.indexOf('export async function relinkMergedCatalogProductMetadata')
  );
  assert.match(mergeFn, /planTransferLotReconciliation/);
  assert.match(mergeFn, /lockProductInventory\(tx, input\.primaryProductId/);
  assert.match(mergeFn, /getCurrentStock/);
  assert.match(mergeFn, /priorOnHand: alloc\.absorbed > 0 \? -alloc\.absorbed : 0/);
});