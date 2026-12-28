import assert from 'node:assert/strict';
import test from 'node:test';
import {
  isReceivePriceJump,
  signedReceiveCaseCostChangePct,
} from '@/lib/domains/receiving/receivePriceJumpAlert';

test('signed receive case cost change', () => {
  assert.equal(signedReceiveCaseCostChangePct(6, 5), 20);
  assert.equal(signedReceiveCaseCostChangePct(4, 5), -20);
});

test('price jump flags above threshold only', () => {
  const threshold = 8;
  assert.equal(
    isReceivePriceJump({ priorReceiveCaseCost: 5, invoiceCaseCost: 6, thresholdPct: threshold }),
    true
  );
  assert.equal(
    isReceivePriceJump({ priorReceiveCaseCost: 5, invoiceCaseCost: 4.5, thresholdPct: threshold }),
    true
  );
  assert.equal(
    isReceivePriceJump({ priorReceiveCaseCost: 5, invoiceCaseCost: 5.39, thresholdPct: threshold }),
    false
  );
  assert.equal(
    isReceivePriceJump({ priorReceiveCaseCost: null, invoiceCaseCost: 10, thresholdPct: threshold }),
    false
  );
  assert.equal(
    isReceivePriceJump({ priorReceiveCaseCost: 0, invoiceCaseCost: 10, thresholdPct: threshold }),
    false
  );
  assert.equal(
    isReceivePriceJump({
      priorReceiveCaseCost: 5,
      invoiceCaseCost: 6,
      thresholdPct: threshold,
      createNew: true,
    }),
    false
  );
});