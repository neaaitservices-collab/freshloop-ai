import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_FRESHLOOP_MONTHLY_COST_USD,
  paybackLabel,
  paybackTooltip,
} from '@/lib/domains/executive/freshLoopMoney';

test('FreshLoop monthly cost defaults to 180 and is labeled a CAD placeholder', () => {
  assert.equal(DEFAULT_FRESHLOOP_MONTHLY_COST_USD, 180);
  assert.equal(paybackTooltip(DEFAULT_FRESHLOOP_MONTHLY_COST_USD), '$180 CAD placeholder ÷ monthly savings');
  assert.equal(paybackLabel(90, DEFAULT_FRESHLOOP_MONTHLY_COST_USD), '2.0 months');
  assert.equal(paybackLabel(360, DEFAULT_FRESHLOOP_MONTHLY_COST_USD), '0.5 months (15 days)');
});

test('payback uses an injected cost and is a dash when savings are not positive', () => {
  assert.equal(paybackLabel(90, 240), '2.7 months');
  assert.equal(paybackTooltip(240), '$240 FreshLoop cost ÷ monthly savings');
  assert.equal(paybackLabel(0, 180), '—');
  assert.equal(paybackLabel(-12.5, 240), '—');
  assert.equal(paybackLabel(null, 240), '—');
});
