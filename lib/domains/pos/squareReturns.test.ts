import assert from 'node:assert/strict';
import test from 'node:test';
import { InventoryLocation, TransactionType } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import { canRunDbIntegrationTests } from '@/lib/testing/databaseTestGuard';
import { getCurrentStock } from '@/lib/domains/inventory/ledger';
import { postPosSales } from '@/lib/domains/pos/postPosSale';
import {
  collectSquareOrderPosSales,
  mapSquareAmountOnlyReturn,
} from '@/lib/domains/pos/square/returns';

test('sale soldAt uses closed_at not updated_at when a refund updates the order on a later day', async () => {
  const day1Closed = '2026-06-01T04:00:00Z';
  const day2Updated = '2026-06-02T04:00:00Z';
  const day2ReturnCreated = '2026-06-02T14:00:00Z';

  const lines = await collectSquareOrderPosSales({
    storeId: 'store-1',
    order: {
      id: 'ord-upd',
      closed_at: day1Closed,
      updated_at: day2Updated,
      line_items: [
        { uid: 'sale-line', catalog_object_id: 'cat-1', quantity: '1', total_money: { amount: 500 } },
      ],
      returns: [
        {
          uid: 'ret-late',
          created_at: day2ReturnCreated,
          return_line_items: [
            {
              uid: 'ret-line',
              catalog_object_id: 'cat-1',
              quantity: '1',
              total_money: { amount: 500 },
            },
          ],
        },
      ],
    },
    resolveProduct: async () => 'prod-1',
  });

  const sale = lines.find((row) => !row.isRefund);
  const refund = lines.find((row) => row.isRefund);
  assert.equal(sale?.soldAt.toISOString(), new Date(day1Closed).toISOString());
  assert.equal(refund?.soldAt.toISOString(), new Date(day2ReturnCreated).toISOString());
});

test('partial return uses returned quantity only', async () => {
  const lines = await collectSquareOrderPosSales({
    storeId: 'store-1',
    order: {
      id: 'ord-1',
      line_items: [
        {
          uid: 'sale-line',
          catalog_object_id: 'cat-1',
          quantity: '2',
          total_money: { amount: 1000 },
        },
      ],
      returns: [
        {
          uid: 'ret-1',
          return_line_items: [
            {
              uid: 'ret-line-1',
              catalog_object_id: 'cat-1',
              quantity: '1',
              total_money: { amount: 500 },
            },
          ],
        },
      ],
    },
    resolveProduct: async () => 'prod-1',
  });
  const sale = lines.find((row) => !row.isRefund);
  const refund = lines.find((row) => row.isRefund);
  assert.equal(sale?.quantity, 2);
  assert.equal(refund?.quantity, 1);
  assert.equal(refund?.externalLineId, 'refund:ret-1:ret-line-1');
});

test('multiple returns on one order stay separate', async () => {
  const lines = await collectSquareOrderPosSales({
    storeId: 'store-1',
    order: {
      id: 'ord-2',
      line_items: [
        { uid: 'l1', catalog_object_id: 'cat-1', quantity: '3', total_money: { amount: 1500 } },
      ],
      returns: [
        {
          uid: 'ret-a',
          return_line_items: [
            { uid: 'rl-a', catalog_object_id: 'cat-1', quantity: '1', total_money: { amount: 500 } },
          ],
        },
        {
          uid: 'ret-b',
          return_line_items: [
            { uid: 'rl-b', catalog_object_id: 'cat-1', quantity: '2', total_money: { amount: 1000 } },
          ],
        },
      ],
    },
    resolveProduct: async () => 'prod-1',
  });
  const refunds = lines.filter((row) => row.isRefund);
  assert.equal(refunds.length, 2);
  assert.deepEqual(
    refunds.map((row) => row.externalLineId).sort(),
    ['refund:ret-a:rl-a', 'refund:ret-b:rl-b']
  );
  assert.equal(refunds.reduce((sum, row) => sum + row.quantity, 0), 3);
});

test('separate Square return order keeps its id and records source sale refs', async () => {
  const lines = await collectSquareOrderPosSales({
    storeId: 'store-1',
    order: {
      id: 'return-order-9',
      updated_at: '2026-06-02T18:30:00Z',
      returns: [
        {
          uid: 'ret-9',
          source_order_id: 'sale-order-9',
          created_at: '2026-06-02T18:30:00Z',
          return_line_items: [
            {
              uid: 'ret-line-9',
              source_line_item_uid: 'sale-line-9',
              catalog_object_id: 'cat-1',
              quantity: '1',
              total_money: { amount: 699 },
            },
          ],
        },
      ],
    },
    resolveProduct: async () => 'prod-1',
  });
  assert.equal(lines.length, 1);
  const refund = lines[0];
  assert.equal(refund?.isRefund, true);
  assert.equal(refund?.externalOrderId, 'return-order-9');
  assert.equal(refund?.externalLineId, 'refund:ret-9:ret-line-9');
  assert.equal(refund?.sourceOrderId, 'sale-order-9');
  assert.equal(refund?.sourceLineUid, 'sale-line-9');
});

test('amount-only return is flagged and has no inventory quantity', () => {
  const mapped = mapSquareAmountOnlyReturn({
    storeId: 'store-1',
    order: { id: 'ord-3' },
    orderReturn: { uid: 'ret-amt', return_amount: { amount: 350 } },
  });
  assert.equal(mapped?.amountOnlyRefund, true);
  assert.equal(mapped?.quantity, 0);
  assert.equal(mapped?.lineRevenueCad, 3.5);
  assert.equal(mapped?.externalLineId, 'refund:ret-amt:amount');
});

const hasDb = canRunDbIntegrationTests();

test('amount-only refund does not change on-hand stock', { skip: !hasDb }, async (t) => {
  const stamp = `pos-amt-only-${Date.now()}`;
  const store = await prisma.store.create({ data: { slug: stamp, name: 'amount only' } });
  const connection = await prisma.posConnection.create({
    data: { storeId: store.id, provider: 'SQUARE', status: 'CONNECTED' },
  });
  const product = await prisma.product.create({
    data: { name: `P ${stamp}`, department: 'GROCERY', retailPrice: 5 },
  });
  await prisma.inventoryTransaction.create({
    data: {
      productId: product.id,
      staffId: 'seed',
      qtyChange: 5,
      transactionType: TransactionType.Receive,
      fromLocation: InventoryLocation.External_Vendor,
      toLocation: InventoryLocation.Retail_Floor,
      unitCostAtTime: 1,
      referenceId: `RCV-${stamp}`,
    },
  });
  t.after(async () => {
    await prisma.ledgerIdempotencyKey.deleteMany({ where: { key: { startsWith: 'sale:pos:' } } });
    await prisma.posSaleImport.deleteMany({ where: { connectionId: connection.id } });
    await prisma.inventoryTransaction.deleteMany({ where: { productId: product.id } });
    await prisma.posConnection.delete({ where: { id: connection.id } });
    await prisma.product.delete({ where: { id: product.id } });
    await prisma.store.delete({ where: { id: store.id } });
  });

  const before = await getCurrentStock(product.id, InventoryLocation.Retail_Floor);
  const amountOnly = mapSquareAmountOnlyReturn({
    storeId: store.id,
    order: { id: 'ord-amt' },
    orderReturn: { uid: 'ret-only', return_amount: { amount: 200 } },
  });
  assert.ok(amountOnly);
  const result = await postPosSales({
    connectionId: connection.id,
    provider: 'SQUARE',
    storeId: store.id,
    staffId: 'test',
    sales: [amountOnly!],
  });
  assert.equal(result.amountOnlyRefunds, 1);
  const after = await getCurrentStock(product.id, InventoryLocation.Retail_Floor);
  assert.equal(after, before);
  const saleTx = await prisma.inventoryTransaction.count({
    where: { productId: product.id, transactionType: TransactionType.Sale },
  });
  assert.equal(saleTx, 0);
});