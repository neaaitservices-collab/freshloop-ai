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