import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { previousCaseCostsFromReceiptRows } from '@/lib/domains/inventory/previousCaseCost';

test('groups receipts newest first and picks the previous case cost per product', () => {
  const previous = previousCaseCostsFromReceiptRows(
    ['grape', 'berry', 'plain'],
    [
      {
        id: 'g3',
        productId: 'grape',
        timestamp: '2027-01-03T00:00:00.000Z',
        unitCostAtTime: 1.3125,
        qtyChange: 32,
        qtyCases: 1,
      },
      {
        id: 'g1',
        productId: 'grape',
        timestamp: '2027-01-01T00:00:00.000Z',
        unitCostAtTime: 1.21875,
        qtyChange: 32,
        qtyCases: 1,
      },
      {
        id: 'g2',
        productId: 'grape',
        timestamp: '2027-01-02T00:00:00.000Z',
        unitCostAtTime: 1.3125,
        qtyChange: 32,
        qtyCases: 1,
      },
      {
        id: 'b1',
        productId: 'berry',
        timestamp: '2027-01-02T00:00:00.000Z',
        unitCostAtTime: 4.125,
        qtyChange: 8,
        qtyCases: 1,
      },
      {
        id: 'b0',
        productId: 'berry',
        timestamp: '2027-01-01T00:00:00.000Z',
        unitCostAtTime: 4.375,
        qtyChange: 8,
        qtyCases: 1,
      },
    ],
    new Map<string, number | null>([
      ['grape', 42],
      ['berry', 33],
      ['plain', 20],
    ])
  );

  assert.equal(previous.get('grape'), 39);
  assert.equal(previous.get('berry'), 35);
  assert.equal(previous.get('plain'), null);
});

test('previousCaseCost loader reads every product in one query', () => {
  const source = readFileSync('lib/domains/inventory/previousCaseCost.ts', 'utf8');
  const queryCount = source.split('prisma.$queryRaw').length - 1;
  assert.equal(queryCount, 1);
  assert.equal(source.includes('prisma.inventoryTransaction.findMany'), false);
  assert.equal(source.includes('for (const productId of productIds) {\n    const rows = await'), false);
  assert.match(source, /ROW_NUMBER\(\) OVER/);
  assert.match(source, /PARTITION BY t\."Product_ID"/);
  assert.match(source, /ranked\.rn <= /);
  assert.match(source, /Prisma\.join\(productIds\)/);
});
