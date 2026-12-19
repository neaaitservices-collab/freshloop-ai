import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

/** Guard must appear before the sensitive call inside the same async function. */
/** Segment layout guards once; inner Live* loaders rely on that outer check. */
const layoutGuardOnly: Array<[string, string]> = [
  ['app/orders/page.tsx', 'loadOrdersBuyList('],
  ['app/receive/page.tsx', 'loadReceivePageBootstrapRsc('],
  ['app/inventory/page.tsx', 'getStockLevelsRsc('],
];

const boundaries: Array<[string, string]> = [
  ['app/inventory/floor/page.tsx', 'getStockLevelsRsc('],
  ['app/admin/page.tsx', 'getAdminStoreStatsBundleRsc('],
  ['app/admin/settings/page.tsx', 'getPlatformSettings('],
  ['app/admin/executive/page.tsx', 'permanentRedirect('],
  ['app/admin/suppliers/page.tsx', 'listSuppliers('],
  ['app/admin/departments/page.tsx', 'loadAdminDepartments('],
  ['app/admin/invoices/page.tsx', 'listAdminInvoices('],
  ['app/admin/invoices/[id]/page.tsx', 'getAdminInvoiceDetail('],
];

test('protected pages guard before sensitive loaders', () => {
  for (const [file, loader] of layoutGuardOnly) {
    const src = readFileSync(file, 'utf8');
    const defaultPart = src.split('export default async function')[1] ?? '';
    assert.ok(defaultPart.includes('guardFreshPage'), `${file} layout must call guardFreshPage`);
    assert.ok(!defaultPart.includes(loader), `${file} layout must not call ${loader} before the Live* boundary`);
  }
  for (const [file, loader] of boundaries) {
    const src = readFileSync(file, 'utf8');
    const parts = src.split(/(?=async function |export default async function )/);
    const owners = parts.filter((part) => part.includes(loader));
    assert.ok(owners.length > 0, `${file} no longer calls ${loader}`);
    for (const part of owners) {
      const guardAt = part.indexOf('guardFreshPage');
      const loadAt = part.indexOf(loader);
      assert.ok(guardAt !== -1 && guardAt < loadAt, `${file} calls ${loader} before guardFreshPage`);
    }
  }
});
