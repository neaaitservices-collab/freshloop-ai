import assert from 'node:assert/strict';
import test from 'node:test';
import { isReadableExternalName, pickExternalName } from '@/lib/domains/pos/externalName';

const externalItemId = 'TRIUSNL5BYK5QPWOC4N44K3L';

test('isReadableExternalName rejects empty values and the raw external id', () => {
  assert.equal(isReadableExternalName('', externalItemId), false);
  assert.equal(isReadableExternalName(externalItemId, externalItemId), false);
  assert.equal(isReadableExternalName('avocado', externalItemId), true);
});

test('pickExternalName prefers readable incoming over id-like existing', () => {
  assert.equal(
    pickExternalName({
      incoming: 'avocado',
      existing: externalItemId,
      externalItemId,
    }),
    'avocado'
  );
});

test('pickExternalName keeps readable existing when incoming is the id', () => {
  assert.equal(
    pickExternalName({
      incoming: externalItemId,
      existing: 'avocado',
      externalItemId,
    }),
    'avocado'
  );
});

test('pickExternalName replaces id-only existing with readable incoming', () => {
  assert.equal(
    pickExternalName({
      incoming: 'avocado',
      existing: externalItemId,
      externalItemId,
    }),
    'avocado'
  );
});

test('pickExternalName falls back to the external id when nothing is readable', () => {
  assert.equal(
    pickExternalName({
      incoming: externalItemId,
      existing: externalItemId,
      externalItemId,
    }),
    externalItemId
  );
});