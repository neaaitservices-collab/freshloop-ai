import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

const FORBIDDEN = [
  'onHand',
  'expectedQty',
  'standardCost',
  'parLevel',
  'getStock',
  'getMovingAverage',
  'getCurrentStock',
];

describe('count session products (blind count)', () => {
  it('domain query selects only catalog identity fields', () => {
    const source = readFileSync('lib/domains/inventory/countSessions/countSessionProducts.ts', 'utf8');
    for (const token of FORBIDDEN) {
      assert.equal(source.includes(token), false, `unexpected blind-count leak: ${token}`);
    }
    assert.match(source, /catalogActive:\s*true/);
    assert.match(source, /mergedIntoId:\s*null/);
    assert.match(source, /isManufactured:\s*false/);
    assert.match(source, /productSellableBaseUnit/);
  });

  it('products API route delegates to listCountSessionProducts only', () => {
    const route = readFileSync('app/api/count-sessions/[id]/products/route.ts', 'utf8');
    assert.match(route, /listCountSessionProducts/);
    assert.equal(route.includes('levels'), false);
  });
});