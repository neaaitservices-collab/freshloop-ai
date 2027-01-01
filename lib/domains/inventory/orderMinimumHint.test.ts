import assert from 'node:assert/strict';
import test from 'node:test';
import { orderMinimumUnitHint } from '@/lib/domains/inventory/orderMinimumHint';

const eachCase = {
  containerSingular: 'case',
  containerPlural: 'cases',
  unitLabel: 'each',
};

test('1 case of 32 each', () => {
  assert.equal(
    orderMinimumUnitHint({ cases: 1, unitsPerCase: 32, ...eachCase }),
    '1 case = 32 each'
  );
});

test('2 cases of 32 each', () => {
  assert.equal(
    orderMinimumUnitHint({ cases: 2, unitsPerCase: 32, ...eachCase }),
    '2 cases = 64 each'
  );
});

test('weight item converts 2 cases of 33.07 lb', () => {
  assert.equal(
    orderMinimumUnitHint({
      cases: 2,
      unitsPerCase: 33.07,
      containerSingular: 'case',
      containerPlural: 'cases',
      unitLabel: 'lb',
    }),
    '2 cases = 66.14 lb'
  );
});

test('unknown units per case returns null', () => {
  assert.equal(orderMinimumUnitHint({ cases: 2, unitsPerCase: null, ...eachCase }), null);
  assert.equal(orderMinimumUnitHint({ cases: 2, unitsPerCase: 0, ...eachCase }), null);
});

test('blank or invalid custom cases return null', () => {
  assert.equal(orderMinimumUnitHint({ cases: '', unitsPerCase: 32, ...eachCase }), null);
  assert.equal(orderMinimumUnitHint({ cases: 'nope', unitsPerCase: 32, ...eachCase }), null);
  assert.equal(orderMinimumUnitHint({ cases: -1, unitsPerCase: 32, ...eachCase }), null);
});
