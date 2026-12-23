import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { FOCUS_RING } from '@/lib/ui/focusRing';

const COLOR_TOKENS: Array<{ name: string; hex: string }> = [
  { name: 'shelf-urgent', hex: '#C4847A' },
  { name: 'shelf-soon', hex: '#C4A574' },
  { name: 'shelf-fresh', hex: '#7F9A78' },
  { name: 'stock-label', hex: '#6E8EAE' },
  { name: 'stock-action', hex: '#3E5C78' },
  { name: 'stock-action-hover', hex: '#4E7090' },
  { name: 'transfer-production-bg', hex: '#163832' },
  { name: 'transfer-production-text', hex: '#7dcec4' },
  { name: 'production-bg', hex: '#0b0f19' },
];

test('globals.css defines sprint A color tokens', () => {
  const css = readFileSync('app/globals.css', 'utf8');
  for (const token of COLOR_TOKENS) {
    assert.match(css, new RegExp(`--color-${token.name}:\\s*${token.hex.replace('#', '#')};`));
  }
});

test('scoped components use tokens not hardcoded hex', () => {
  const files = [
    'components/features/inventory/CaseBoard.tsx',
    'components/features/inventory/RetailFloorItemCardMeta.tsx',
    'components/features/inventory/SubInventoryTransferBar.tsx',
    'components/features/production/ProductionDashboard.tsx',
    'components/features/production/ProductionDashboardHeader.tsx',
  ];
  for (const file of files) {
    const src = readFileSync(file, 'utf8');
    assert.doesNotMatch(src, /\[#/);
  }
});

const CN_FILES = [
  'components/features/inventory/SubInventoryTransferBar.tsx',
  'components/features/inventory/CaseBoard.tsx',
  'components/layout/Navigation.tsx',
  'components/features/production/ProductionDashboardHeader.tsx',
  'components/ui/DepartmentBadge.tsx',
  'components/ui/YieldFields.tsx',
  'components/ui/MarginBadge.tsx',
  'components/ui/PullSliderControl.tsx',
  'components/features/receive/PendingInvoiceQueue.tsx',
];

test('cn() adoption in sprint files', () => {
  for (const file of CN_FILES) {
    const src = readFileSync(file, 'utf8');
    assert.match(src, /from ['"]@\/lib\/utils\/cn['"]/);
    assert.doesNotMatch(src, /className=\{`/);
  }
});

test('Navigation imports shared focus ring', () => {
  const src = readFileSync('components/layout/Navigation.tsx', 'utf8');
  assert.match(src, /from ['"]@\/lib\/ui\/focusRing['"]/);
});

test('FOCUS_RING matches AdminViewTabs string', () => {
  const tabs = readFileSync('components/features/admin/AdminViewTabs.tsx', 'utf8');
  const match = tabs.match(/const focusRing =\s*\n\s*'([^']+)'/);
  assert.ok(match);
  assert.equal(FOCUS_RING, match[1]);
});

test('AdminStats KPI values use tabular-nums', () => {
  const src = readFileSync('components/features/admin/AdminStats.tsx', 'utf8');
  assert.match(src, /shrink-0 text-right text-xl font-black tracking-tight tabular-nums text-slate-50/);
  assert.match(src, /shrink-0 text-right text-xl font-black tabular-nums text-emerald-200/);
});

test('Admin store switcher gutter and touch target', () => {
  const switcher = readFileSync('components/features/admin/AdminStoreSwitcher.tsx', 'utf8');
  assert.match(switcher, /mr-3/);
  assert.match(switcher, /sm:mr-6/);
  assert.doesNotMatch(switcher, /min-h-9/);
  const layout = readFileSync('app/admin/layout.tsx', 'utf8');
  assert.match(layout, /flex flex-wrap items-start justify-between gap-3/);
});

test('44px touch targets in date fields and admin actions', () => {
  const invoice = readFileSync('components/features/receive/InvoiceDateField.tsx', 'utf8');
  assert.match(invoice, /h-11 w-11/);
  assert.doesNotMatch(invoice, /h-8 w-8/);
  const expiry = readFileSync('components/features/inventory/ExpirationDateField.tsx', 'utf8');
  assert.match(expiry, /h-11 w-11/);
  assert.doesNotMatch(expiry, /h-8 w-8/);
  const count = readFileSync('components/features/inventory/CountSessionWorkspace.tsx', 'utf8');
  assert.match(count, /min-h-11/);
  const stores = readFileSync('components/features/admin/AdminStoresPanel.tsx', 'utf8');
  assert.doesNotMatch(stores, /min-h-9/);
  const units = readFileSync('components/features/admin/UnitsCatalogPanel.tsx', 'utf8');
  assert.doesNotMatch(units, /min-h-9/);
  const pos = readFileSync('components/features/admin/PosConnectionModal.tsx', 'utf8');
  assert.doesNotMatch(pos, /min-h-9/);
});

test('accessible names on admin and production forms', () => {
  const stores = readFileSync('components/features/admin/AdminStoresPanel.tsx', 'utf8');
  assert.match(stores, /aria-label="Store name"/);
  assert.match(stores, /aria-label="Slug \(optional\)"/);
  assert.match(stores, /aria-label="Timezone"/);
  const units = readFileSync('components/features/admin/UnitsCatalogPanel.tsx', 'utf8');
  assert.match(units, /aria-label="Name"/);
  assert.match(units, /aria-label="Abbrev"/);
  assert.match(units, /aria-label="Dimension"/);
  assert.match(units, /aria-label="Factor to base"/);
  const pos = readFileSync('components/features/admin/PosConnectionModal.tsx', 'utf8');
  assert.match(pos, /aria-label="Sync sales from"/);
  assert.match(pos, /aria-label="Search catalog"/);
  const count = readFileSync('components/features/inventory/CountSessionWorkspace.tsx', 'utf8');
  assert.match(count, /aria-label="Search or scan"/);
  const recipe = readFileSync('components/features/recipes/RecipeProductionModal.tsx', 'utf8');
  assert.match(recipe, /aria-label="Rescue recipe \(BOM\)"/);
  assert.match(recipe, /aria-label="Portions produced"/);
  assert.match(recipe, /aria-label=\{`Actual weight for \$\{row\.name\}`\}/);
  assert.match(recipe, /aria-label="Batch notes \(optional\)"/);
});

test('PendingInvoiceQueue PR301 accessibility cleanup', () => {
  const src = readFileSync('components/features/receive/PendingInvoiceQueue.tsx', 'utf8');
  assert.match(src, /pendingInvoiceCollapsedHelper/);
  assert.match(src, /PENDING_INVOICE_EXPANDED_HELPER/);
  assert.match(src, /open \? listId : undefined/);
  const toggleStart = src.indexOf('<button');
  assert.ok(toggleStart >= 0);
  const toggleEnd = src.indexOf('</button>', toggleStart);
  assert.ok(toggleEnd > toggleStart);
  const toggleBlock = src.slice(toggleStart, toggleEnd);
  assert.doesNotMatch(toggleBlock, /<h2/);
  assert.match(src, /aria-expanded/);
  assert.match(src, /ChevronRight/);
  assert.match(src, /ChevronDown/);
  assert.match(src, /useState\(false\)/);
});

test('AdminStoresPanel transfer-out UI unchanged', () => {
  const src = readFileSync('components/features/admin/AdminStoresPanel.tsx', 'utf8');
  assert.doesNotMatch(src, /Can transfer out/);
  const hasRetailMatches = src.match(/Has retail floor/g);
  assert.equal(hasRetailMatches?.length, 2);
});

test('frontend standards doc exists', () => {
  assert.equal(existsSync('docs/FRONTEND_STANDARDS.md'), true);
});