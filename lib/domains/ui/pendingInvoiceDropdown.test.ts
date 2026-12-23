import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  PENDING_INVOICE_COLLAPSED_HELPER_DISCARD,
  PENDING_INVOICE_COLLAPSED_HELPER_NO_DISCARD,
  PENDING_INVOICE_EXPANDED_HELPER,
  countPendingInvoicesWithStatus,
  pendingInvoiceCollapsedHelper,
  pendingInvoiceSummaryPillLabel,
} from './pendingInvoiceDropdown';

test('ready count counts only status ready', () => {
  const statuses = ['ready', 'scanning', 'ready', 'failed'] as const;
  assert.equal(countPendingInvoicesWithStatus(statuses, 'ready'), 2);
  assert.equal(countPendingInvoicesWithStatus(statuses, 'failed'), 1);
  assert.equal(countPendingInvoicesWithStatus(statuses, 'scanning'), 1);
});

test('summary pill label prefers ready, then failed, else null', () => {
  assert.equal(pendingInvoiceSummaryPillLabel(2, 1), '2 Ready');
  assert.equal(pendingInvoiceSummaryPillLabel(0, 3), '3 Failed');
  assert.equal(pendingInvoiceSummaryPillLabel(0, 0), null);
});

test('collapsed and expanded helper copy', () => {
  assert.equal(pendingInvoiceCollapsedHelper(true), PENDING_INVOICE_COLLAPSED_HELPER_DISCARD);
  assert.equal(
    pendingInvoiceCollapsedHelper(false),
    PENDING_INVOICE_COLLAPSED_HELPER_NO_DISCARD
  );
  assert.equal(
    pendingInvoiceCollapsedHelper(true),
    'Tap to review or discard scanned invoices'
  );
  assert.equal(pendingInvoiceCollapsedHelper(false), 'Tap to review scanned invoices');
  assert.equal(
    PENDING_INVOICE_EXPANDED_HELPER,
    'Scanned invoices wait here until someone receives them.'
  );
});

test('PendingInvoiceQueue dropdown source', () => {
  const src = readFileSync('components/features/receive/PendingInvoiceQueue.tsx', 'utf8');
  assert.match(src, /aria-expanded/);
  assert.match(src, /ChevronRight/);
  assert.match(src, /ChevronDown/);
  assert.match(src, /Tap to review or discard scanned invoices/);
  assert.match(src, /Tap to review scanned invoices/);
  assert.match(src, /Scanned invoices wait here until someone receives them\./);
  assert.match(src, /canDiscard/);
  assert.match(src, /Review & receive/);
  assert.match(src, /Yes, discard/);
  assert.match(src, /Keep/);
  assert.match(src, /useState\(false\)/);
});

test('AdminStoresPanel hides transfer-out UI but keeps API field', () => {
  const src = readFileSync('components/features/admin/AdminStoresPanel.tsx', 'utf8');
  assert.doesNotMatch(src, /Can transfer out/);
  const hasRetailMatches = src.match(/Has retail floor/g);
  assert.equal(hasRetailMatches?.length, 2);
  assert.match(src, /canTransferOut: draft\.canTransferOut/);
});