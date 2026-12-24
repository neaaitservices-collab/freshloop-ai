import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyAdminSettingsStoreIdentity,
  isOperationalSettingsFallback,
} from '@/lib/domains/stats/adminSettingsStoreIdentity';
import type { OperationalStoreScope } from '@/lib/domains/stores/operationalStoreScope';

const storeBScope: OperationalStoreScope = {
  storeId: 'store-b',
  defaultStoreId: 'store-a',
  isDefaultStore: false,
  multiStore: true,
};

test('fallback settings use inherited numeric row but not default identity', () => {
  assert.equal(isOperationalSettingsFallback(storeBScope, { storeId: 'store-a' }), true);
  assert.equal(isOperationalSettingsFallback(storeBScope, { storeId: 'store-b' }), false);
});

test('applyAdminSettingsStoreIdentity clears count report email on fallback', async () => {
  const identity = await applyAdminSettingsStoreIdentity(
    storeBScope,
    { storeId: 'store-a', storeName: 'FreshLoop Demo Store' },
    'counts@store-a.example'
  );
  assert.equal(identity.countReportEmail, null);
  assert.notEqual(identity.storeName, 'FreshLoop Demo Store');
});