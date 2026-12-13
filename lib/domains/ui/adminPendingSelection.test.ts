import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  reconcileAdminTabPendingHref,
  type AdminViewHref,
} from '@/components/features/admin/AdminViewTabs';
import {
  reconcileNavPendingHref,
  resolveDisplaySelection,
  settlePendingSelection,
} from '@/lib/domains/ui/adminPendingSelection';

function read(rel: string): string {
  return fs.readFileSync(path.join(process.cwd(), rel), 'utf8');
}

test('displayed selection prefers pending over committed', () => {
  assert.equal(resolveDisplaySelection('today', 'last7'), 'last7');
  assert.equal(resolveDisplaySelection('today', null), 'today');
});

test('pending clears once committed catches up', () => {
  assert.equal(settlePendingSelection('last7', 'last7'), null);
  assert.equal(settlePendingSelection('today', 'last7'), 'last7');
  assert.equal(settlePendingSelection('last7', null), null);
});

test('admin tab pending clears when committed catches up or transition ends', () => {
  let pending: AdminViewHref | null = '/admin/suppliers';
  const committedBefore: AdminViewHref = '/admin';

  pending = settlePendingSelection(committedBefore, pending);
  assert.equal(pending, '/admin/suppliers');

  pending = reconcileAdminTabPendingHref(committedBefore, pending, true);
  assert.equal(pending, '/admin/suppliers');

  pending = reconcileAdminTabPendingHref(committedBefore, pending, false);
  assert.equal(pending, null);

  pending = '/admin/suppliers';
  const committedAfter: AdminViewHref = '/admin/suppliers';
  pending = settlePendingSelection(committedAfter, pending);
  assert.equal(pending, null);

  pending = '/admin';
  assert.equal(
    reconcileAdminTabPendingHref('/admin', settlePendingSelection('/admin', pending), true),
    null
  );
});

test('primary nav pending clears when committed catches up or transition ends', () => {
  let pending: string | null = '/inventory';
  const committedBefore = '/receive';

  pending = settlePendingSelection(committedBefore, pending);
  assert.equal(pending, '/inventory');

  pending = reconcileNavPendingHref(committedBefore, pending, true);
  assert.equal(pending, '/inventory');

  pending = reconcileNavPendingHref(committedBefore, pending, false);
  assert.equal(pending, null);

  pending = '/production';
  const committedAfter = '/production';
  pending = settlePendingSelection(committedAfter, pending);
  assert.equal(pending, null);
});

test('rapid clicks keep the latest pending selection', () => {
  let pending: string | null = null;
  pending = 'tab-a';
  assert.equal(resolveDisplaySelection('overview', pending), 'tab-a');
  pending = 'tab-b';
  assert.equal(resolveDisplaySelection('overview', pending), 'tab-b');
  assert.equal(settlePendingSelection('tab-a', pending), 'tab-b');
  assert.equal(resolveDisplaySelection('tab-a', settlePendingSelection('tab-a', pending)), 'tab-b');
  assert.equal(settlePendingSelection('tab-b', pending), null);
});

test('admin date filter and tabs use pending selection helpers and busy indicators', () => {
  const dateFilter = read('components/features/admin/StatsDateFilter.tsx');
  assert.match(dateFilter, /adminPendingSelection/);
  assert.match(dateFilter, /resolveDisplaySelection/);
  assert.match(dateFilter, /settlePendingSelection/);
  assert.match(dateFilter, /aria-busy/);
  assert.match(dateFilter, /Loader2|animate-spin/);
  for (const label of ['Today', '7 days', '30 days', '90 days', 'Month to date', 'Custom']) {
    assert.match(dateFilter, new RegExp(label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  }

  const tabs = read('components/features/admin/AdminViewTabs.tsx');
  assert.match(tabs, /adminPendingSelection/);
  assert.match(tabs, /aria-busy/);
  assert.match(tabs, /Loader2|animate-spin/);
  for (const label of ['Overview', 'Suppliers', 'Departments', 'Sales CSV']) {
    assert.match(tabs, new RegExp(label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  }

  const navigation = read('components/layout/Navigation.tsx');
  assert.match(navigation, /adminPendingSelection/);
  assert.match(navigation, /reconcileNavPendingHref/);
  assert.match(navigation, /useTransition/);
  assert.doesNotMatch(navigation, /prefetch=\{false\}/);
  assert.match(navigation, /Loader2|animate-spin/);
});