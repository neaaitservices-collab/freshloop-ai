import assert from 'node:assert/strict';
import test from 'node:test';
import {
  attentionCountForLines,
  attentionLineIndexes,
  defaultLineFilter,
  lineNeedsAttention,
  visibleLineIndexes,
} from '@/lib/domains/receiving/receiveAttentionFilter';

const clear = {
  needsCatalog: false,
  requiresApproval: false,
  priceJump: false,
  abovePriceList: false,
  dockCredit: false,
  zeroMisreadNeedsPrice: false,
};

test('attention reasons and defaults', () => {
  assert.equal(lineNeedsAttention({ ...clear, priceJump: true }), true);
  const facts = [{ ...clear }, { ...clear, dockCredit: true }, { ...clear }];
  assert.equal(attentionCountForLines(facts), 1);
  assert.equal(defaultLineFilter(1), 'attention');
  assert.equal(defaultLineFilter(0), 'all');
  const indexes = attentionLineIndexes(facts);
  assert.deepEqual(indexes, [1]);
  assert.deepEqual(
    visibleLineIndexes({ filter: 'attention', totalLineCount: 5, attentionIndexes: indexes }),
    [1]
  );
  assert.deepEqual(
    visibleLineIndexes({ filter: 'all', totalLineCount: 5, attentionIndexes: indexes }),
    [0, 1, 2]
  );
});

test('each attention reason alone counts', () => {
  const reasons: Array<keyof typeof clear> = [
    'needsCatalog',
    'requiresApproval',
    'priceJump',
    'abovePriceList',
    'dockCredit',
    'zeroMisreadNeedsPrice',
  ];
  for (const key of reasons) {
    const facts = [{ ...clear, [key]: true }];
    assert.equal(attentionCountForLines(facts), 1, key);
    assert.deepEqual(attentionLineIndexes(facts), [0], key);
  }
});

test('needs attention returns every matching index beyond three lines', () => {
  const facts = Array.from({ length: 6 }, (_, index) => ({
    ...clear,
    priceJump: index % 2 === 0,
  }));
  const indexes = attentionLineIndexes(facts);
  assert.deepEqual(indexes, [0, 2, 4]);
  assert.deepEqual(
    visibleLineIndexes({ filter: 'attention', totalLineCount: 6, attentionIndexes: indexes }),
    indexes
  );
});