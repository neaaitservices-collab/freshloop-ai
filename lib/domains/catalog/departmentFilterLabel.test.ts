import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { departmentFilterLabel } from '@/lib/domains/catalog/departmentFilterLabel';

test('departmentFilterLabel uses seed and humanised names when name mirrors code', () => {
  assert.equal(
    departmentFilterLabel({ code: 'BEER_ALCOHOL', name: 'BEER_ALCOHOL' }),
    'Beer & Alcohol'
  );
  assert.equal(departmentFilterLabel({ code: 'DELI_KITCHEN', name: '' }), 'Deli / Production');
  assert.equal(
    departmentFilterLabel({ code: 'PRODUCE', name: 'Fresh Produce' }),
    'Fresh Produce'
  );
  assert.equal(
    departmentFilterLabel({ code: 'FROZEN_FOOD', name: 'FROZEN_FOOD' }),
    'Frozen Food'
  );
});

test('pending invoice reads no longer filter drafts by expiresAt age', () => {
  const store = readFileSync('lib/domains/receiving/pendingInvoiceStore.ts', 'utf8');
  const openStore = readFileSync('lib/domains/receiving/openInvoiceScanStore.ts', 'utf8');
  const scanRun = readFileSync('lib/domains/receiving/invoicePageScanRun.ts', 'utf8');
  const guard = readFileSync('lib/domains/receiving/sampleReceivingGuard.ts', 'utf8');
  assert.doesNotMatch(store, /expiresAt:\s*\{\s*gt:\s*now\s*\}/);
  assert.doesNotMatch(openStore, /expiresAt:\s*\{\s*gt:\s*now\s*\}/);
  assert.doesNotMatch(scanRun, /expiresAt:\s*\{\s*gt:\s*now\s*\}/);
  assert.doesNotMatch(guard, /Invoice scan expired\. Scan the invoice again\./);
});