import assert from 'node:assert/strict';
import test from 'node:test';
import {
  decideMonthlyCostEdit,
  decodeStoreSettingName,
  DEFAULT_FRESHLOOP_MONTHLY_COST_USD,
  encodeStoreSettingName,
  monthlyCostField,
  parseFreshLoopMonthlyCost,
  paybackLabel,
  paybackTooltip,
  resolveFreshLoopMonthlyCost,
} from '@/lib/domains/executive/freshLoopMoney';

test('FreshLoop monthly cost defaults to 180 and keeps an edited value', () => {
  assert.equal(DEFAULT_FRESHLOOP_MONTHLY_COST_USD, 180);
  assert.equal(resolveFreshLoopMonthlyCost(null), 180);
  assert.equal(resolveFreshLoopMonthlyCost(undefined), 180);
  assert.equal(decodeStoreSettingName('FreshLoop Independent Market').monthlyCost, null);
  assert.equal(encodeStoreSettingName('FreshLoop Independent Market', 180), 'FreshLoop Independent Market');

  const stored = encodeStoreSettingName('FreshLoop Independent Market', 240);
  const decoded = decodeStoreSettingName(stored);
  assert.equal(decoded.storeName, 'FreshLoop Independent Market');
  assert.equal(decoded.monthlyCost, 240);
  assert.equal(resolveFreshLoopMonthlyCost(decoded.monthlyCost), 240);
  assert.equal(paybackTooltip(180), '$180 FreshLoop cost ÷ monthly savings');
  assert.equal(paybackTooltip(240), '$240 FreshLoop cost ÷ monthly savings');
  assert.equal(paybackLabel(90, 180), '2.0 months');
  assert.equal(paybackLabel(360, 180), '0.5 months (15 days)');
  assert.equal(paybackLabel(90, 240), '2.7 months');
});

test('payback is a dash when monthly savings are not positive', () => {
  assert.equal(paybackLabel(0, 180), '—');
  assert.equal(paybackLabel(-12.5, 180), '—');
  assert.equal(paybackLabel(null, 240), '—');
  assert.equal(parseFreshLoopMonthlyCost(-1).ok, false);
  assert.equal(parseFreshLoopMonthlyCost('').ok, false);
  assert.deepEqual(parseFreshLoopMonthlyCost('180'), { ok: true, cost: 180 });
});

test('only an admin can change the monthly cost', () => {
  const absent = monthlyCostField({});
  assert.equal(decideMonthlyCostEdit({ role: 'STORE_MANAGER', stored: 240, field: absent }).ok, true);
  const same = decideMonthlyCostEdit({
    role: 'STORE_MANAGER',
    stored: null,
    field: { state: 'value', cost: 180 },
  });
  assert.deepEqual(same, { ok: true, cost: 180 });
  const blocked = decideMonthlyCostEdit({
    role: 'STORE_MANAGER',
    stored: null,
    field: { state: 'value', cost: 240 },
  });
  assert.equal(blocked.ok, false);
  if (!blocked.ok) assert.equal(blocked.status, 403);
  const edited = decideMonthlyCostEdit({
    role: 'ADMIN',
    stored: null,
    field: { state: 'value', cost: 240 },
  });
  assert.deepEqual(edited, { ok: true, cost: 240 });
});
