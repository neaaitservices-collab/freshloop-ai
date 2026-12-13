import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  isPrimaryNavHrefActive,
  navItemAppearsActive,
  navItemShowsPendingCue,
  reconcileNavPendingHref,
  shouldInterceptNavClick,
} from '@/lib/navigation/navPendingSelection';

function read(rel: string): string {
  return readFileSync(rel, 'utf8');
}

const plainClick = {
  button: 0,
  metaKey: false,
  ctrlKey: false,
  shiftKey: false,
  altKey: false,
};

test('primary nav active rules keep floor and executive off the parent tabs', () => {
  assert.equal(isPrimaryNavHrefActive('/receive', '/receive'), true);
  assert.equal(isPrimaryNavHrefActive('/receive/new', '/receive'), true);
  assert.equal(isPrimaryNavHrefActive('/inventory', '/inventory'), true);
  assert.equal(isPrimaryNavHrefActive('/inventory/counts', '/inventory'), true);
  assert.equal(isPrimaryNavHrefActive('/inventory/floor', '/inventory'), false);
  assert.equal(isPrimaryNavHrefActive('/inventory/floor/item', '/inventory'), false);
  assert.equal(isPrimaryNavHrefActive('/inventory/floor', '/inventory/floor'), true);
  assert.equal(isPrimaryNavHrefActive('/admin', '/admin'), true);
  assert.equal(isPrimaryNavHrefActive('/admin/suppliers', '/admin'), true);
  assert.equal(isPrimaryNavHrefActive('/admin/settings', '/admin'), true);
  assert.equal(isPrimaryNavHrefActive('/admin/executive', '/admin'), false);
  assert.equal(isPrimaryNavHrefActive('/admin/executive/detail', '/admin'), false);
  assert.equal(isPrimaryNavHrefActive('/production', '/orders'), false);
});

test('a pending tap highlights only the tapped tab until the route commits', () => {
  assert.equal(navItemAppearsActive('/receive', '/receive', null), true);
  assert.equal(navItemAppearsActive('/receive', '/inventory', null), false);
  assert.equal(navItemAppearsActive('/receive', '/inventory', '/inventory'), true);
  assert.equal(navItemAppearsActive('/receive', '/receive', '/inventory'), false);

  assert.equal(navItemAppearsActive('/admin/suppliers', '/admin', null), true);
  assert.equal(navItemAppearsActive('/admin/suppliers', '/admin/suppliers', null), true);
  assert.equal(navItemAppearsActive('/admin/suppliers', '/admin', '/receive'), false);
  assert.equal(navItemAppearsActive('/admin/suppliers', '/receive', '/receive'), true);

  let pending: string | null = '/inventory';
  assert.equal(navItemAppearsActive('/receive', '/inventory', pending), true);
  pending = '/production';
  assert.equal(navItemAppearsActive('/receive', '/inventory', pending), false);
  assert.equal(navItemAppearsActive('/receive', '/production', pending), true);
});

test('pending cue shows only while the tapped href is still ahead of the pathname', () => {
  assert.equal(navItemShowsPendingCue('/receive', '/inventory', '/inventory'), true);
  assert.equal(navItemShowsPendingCue('/receive', '/receive', '/inventory'), false);
  assert.equal(navItemShowsPendingCue('/inventory', '/inventory', '/inventory'), false);
  assert.equal(navItemShowsPendingCue('/inventory/counts', '/inventory', '/inventory'), false);
  assert.equal(navItemShowsPendingCue('/receive', '/receive', null), false);
});

test('nav pending clears when the pathname catches up or the transition ends', () => {
  assert.equal(reconcileNavPendingHref('/receive', null, true), null);
  assert.equal(reconcileNavPendingHref('/receive', null, false), null);
  assert.equal(reconcileNavPendingHref('/receive', '/inventory', true), '/inventory');
  assert.equal(reconcileNavPendingHref('/inventory', '/inventory', true), null);
  assert.equal(reconcileNavPendingHref('/inventory/counts', '/inventory', true), null);
  assert.equal(reconcileNavPendingHref('/receive', '/inventory', false), null);
  assert.equal(reconcileNavPendingHref('/receive', '/receive', false), null);
  assert.equal(reconcileNavPendingHref('/inventory', '/inventory/floor', true), '/inventory/floor');
  assert.equal(reconcileNavPendingHref('/admin/executive', '/admin', true), '/admin');

  let pending: string | null = '/production';
  pending = reconcileNavPendingHref('/receive', pending, true);
  assert.equal(pending, '/production');
  pending = reconcileNavPendingHref('/production', pending, true);
  assert.equal(pending, null);

  pending = '/orders';
  pending = reconcileNavPendingHref('/receive', pending, false);
  assert.equal(pending, null);
});

test('modified and middle clicks stay on the browser and are not intercepted', () => {
  assert.equal(shouldInterceptNavClick(plainClick), true);
  assert.equal(shouldInterceptNavClick({ ...plainClick, metaKey: true }), false);
  assert.equal(shouldInterceptNavClick({ ...plainClick, ctrlKey: true }), false);
  assert.equal(shouldInterceptNavClick({ ...plainClick, shiftKey: true }), false);
  assert.equal(shouldInterceptNavClick({ ...plainClick, altKey: true }), false);
  assert.equal(shouldInterceptNavClick({ ...plainClick, button: 1 }), false);
  assert.equal(shouldInterceptNavClick({ ...plainClick, button: 2 }), false);
});

test('primary nav and admin tabs prefetch route shells and show an instant pending cue', () => {
  const nav = read('components/layout/Navigation.tsx');
  assert.equal(nav.includes('prefetch={false}'), false);
  assert.match(nav, /useTransition/);
  assert.match(nav, /pendingHref/);
  assert.match(nav, /Loader2/);
  assert.match(nav, /reconcileNavPendingHref/);
  assert.match(nav, /navItemAppearsActive/);
  assert.match(nav, /shouldInterceptNavClick/);
  assert.match(nav, /signOutUser/);
  assert.equal(/text-\[(?:8|9|10|11)px\]/.test(nav), false);

  const tabs = read('components/features/admin/AdminViewTabs.tsx');
  assert.equal(tabs.includes('prefetch={false}'), false);
  assert.match(tabs, /useTransition/);
  assert.match(tabs, /Loader2/);
});
