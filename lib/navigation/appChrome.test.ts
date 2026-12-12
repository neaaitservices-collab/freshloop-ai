import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { adminHeaderMode, shouldShowAppShell } from '@/lib/navigation/appChrome';

function read(path: string): string {
  return readFileSync(path, 'utf8');
}

test('shouldShowAppShell is true for signed-in protected app routes', () => {
  const paths = [
    '/receive',
    '/inventory',
    '/production',
    '/admin',
    '/admin/suppliers',
    '/orders',
    '/profile',
    '/inventory/floor',
  ];
  for (const path of paths) {
    assert.equal(shouldShowAppShell(path, true), true, path);
  }
});

test('shouldShowAppShell is false on auth pages even when signed in', () => {
  const paths = [
    '/login',
    '/login?callbackUrl=/admin',
    '/signup',
    '/forgot-password',
    '/reset-password',
  ];
  for (const path of paths) {
    assert.equal(shouldShowAppShell(path, true), false, path);
  }
});

test('shouldShowAppShell is false when not signed in', () => {
  const paths = [
    '/receive',
    '/inventory',
    '/admin',
    '/login',
    '/',
    '/unknown-route',
  ];
  for (const path of paths) {
    assert.equal(shouldShowAppShell(path, false), false, path);
  }
});

test('shouldShowAppShell is false for redirect-only and unknown routes', () => {
  const signedInFalse = ['/', '/dashboard', '/floor', '/recipes', '/rescue', '/not-found-here'];
  for (const path of signedInFalse) {
    assert.equal(shouldShowAppShell(path, true), false, path);
  }
  assert.equal(shouldShowAppShell('/inventory/', true), true);
  assert.equal(shouldShowAppShell('/inventory?tab=floor', true), true);
  assert.equal(shouldShowAppShell('/inventoryx', true), false);
});

test('adminHeaderMode matches admin tab routes', () => {
  assert.deepEqual(adminHeaderMode('/admin'), {
    show: true,
    dateFilter: true,
    titleTag: 'h1',
  });
  for (const path of [
    '/admin/suppliers',
    '/admin/departments',
    '/admin/sales-import',
    '/admin/invoices',
    '/admin/invoices/abc',
  ]) {
    assert.deepEqual(
      adminHeaderMode(path),
      { show: true, dateFilter: false, titleTag: 'p' },
      path
    );
  }
  assert.deepEqual(adminHeaderMode('/admin/settings'), {
    show: false,
    dateFilter: false,
    titleTag: 'p',
  });
  assert.deepEqual(adminHeaderMode('/receive'), {
    show: false,
    dateFilter: false,
    titleTag: 'p',
  });
});

test('persistent shell wiring source checks', () => {
  const rootLayout = read('app/layout.tsx');
  assert.match(rootLayout, /PersistentAppChrome/);

  const protectedShell = read('components/layout/ProtectedShell.tsx');
  assert.equal(protectedShell.includes('AppShellLayout'), false);

  const adminLayout = read('app/admin/layout.tsx');
  assert.match(adminLayout, /AdminSectionHeader/);

  for (const page of [
    'app/admin/page.tsx',
    'app/admin/suppliers/page.tsx',
    'app/admin/departments/page.tsx',
    'app/admin/invoices/page.tsx',
    'app/admin/invoices/[id]/page.tsx',
  ]) {
    assert.equal(read(page).includes('<AdminSectionHeader'), false, page);
  }

  const chrome = read('components/layout/PersistentAppChrome.tsx');
  assert.equal(chrome.includes('Suspense'), false);
});