import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  buildPartialOrderingSettingsPatch,
  parseOrderingSettingsNumericInput,
  type OrderingSettingsDraftFields,
} from '@/components/features/admin/OrderingSettingsPanel';

const baseDraft: OrderingSettingsDraftFields = {
  lookbackDays: '7',
  slowLookbackDays: '14',
  slowThreshold: '1',
  deliveryDays: '2',
  nextOrderDays: '1',
  safetyDays: '1',
  capPerishables: true,
};

test('unchanged form does not build a PATCH body', () => {
  assert.equal(
    buildPartialOrderingSettingsPatch('store', 'store-1', baseDraft, new Set()),
    null
  );
});

test('save sends only the edited store field', () => {
  const draft = { ...baseDraft, lookbackDays: '10' };
  const body = buildPartialOrderingSettingsPatch('store', 'store-1', draft, new Set(['lookbackDays']));
  assert.deepEqual(body, {
    scope: 'store',
    targetStoreId: 'store-1',
    lookbackDays: 10,
  });
  assert.equal('slowLookbackDays' in (body ?? {}), false);
});

test('cleared numeric field sends null to inherit', () => {
  assert.equal(parseOrderingSettingsNumericInput(''), null);
  assert.equal(parseOrderingSettingsNumericInput('   '), null);
  const body = buildPartialOrderingSettingsPatch('defaults', '', { ...baseDraft, safetyDays: '  ' }, new Set(['safetyDays']));
  assert.deepEqual(body, { scope: 'defaults', safetyDays: null });
});

test('explicit zero sends 0', () => {
  assert.equal(parseOrderingSettingsNumericInput('0'), 0);
  const body = buildPartialOrderingSettingsPatch(
    'store',
    'store-2',
    { ...baseDraft, safetyDays: '0' },
    new Set(['safetyDays'])
  );
  assert.deepEqual(body, { scope: 'store', targetStoreId: 'store-2', safetyDays: 0 });
});

test('OrderingSettingsPanel tracks edits and partial PATCH payloads', () => {
  const source = readFileSync('components/features/admin/OrderingSettingsPanel.tsx', 'utf8');
  assert.match(source, /editedFields/);
  assert.match(source, /buildPartialOrderingSettingsPatch/);
  assert.match(source, /clearEditedFields/);
  assert.match(source, /No changes to save/);
  assert.doesNotMatch(source, /lookbackDays: Number\(draft\.lookbackDays\)/);
});