import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { formatCurrency } from '@/lib/domains/receiving/yieldPricing';
import {
  computeItemMargin,
  formatMarginPct,
  formatProfitPerUnit,
  itemMarginAccessibleLabel,
} from '@/lib/domains/inventory/itemMargin';

const blackberries = {
  receiveCaseCost: 44.75,
  receivePackSize: 12,
  casePackSize: 12,
  splitFactor: 1,
  yieldMultiplier: 1,
  unitCost: 44.75 / 12,
  retailPrice: 6,
  targetMargin: 0.4,
};

test('Blackberries: $44.75 case / 12 at $6.00 is 37.8% and $2.27 profit, below 0.4 target', () => {
  const result = computeItemMargin(blackberries);
  assert.equal(result.kind, 'value');
  if (result.kind !== 'value') return;
  assert.equal(formatMarginPct(result.marginPct), '37.8%');
  assert.equal(formatCurrency(result.profitPerUnit), '$2.27');
  assert.equal(formatProfitPerUnit(result.profitPerUnit, 'each'), '$2.27/each');
  assert.equal(result.belowTarget, true);
  assert.equal(result.targetMargin, 0.4);
  assert.equal(itemMarginAccessibleLabel(result), 'Margin 37.8%, target 40%');
});

test('Weight item: case $47 for 33.07 lb at $2.50/lb is 43.2% and $1.08/lb', () => {
  const result = computeItemMargin({
    receiveCaseCost: 47,
    receivePackSize: 1,
    casePackSize: 1,
    splitFactor: 1,
    yieldMultiplier: 33.07,
    unitCost: 47 / 33.07,
    retailPrice: 2.5,
    targetMargin: 0.4,
  });
  assert.equal(result.kind, 'value');
  if (result.kind !== 'value') return;
  const costPerLb = 47 / 33.07;
  assert.ok(Math.abs(costPerLb - 1.4212) < 0.00005);
  assert.ok(Math.abs(result.profitPerUnit - (2.5 - costPerLb)) < 1e-12);
  assert.equal(formatMarginPct(result.marginPct), '43.2%');
  assert.equal(formatCurrency(result.profitPerUnit), '$1.08');
  assert.equal(formatProfitPerUnit(result.profitPerUnit, 'lb'), '$1.08/lb');
  assert.equal(result.belowTarget, false);
});

test('Missing price, price 0, and zero cost return none', () => {
  assert.deepEqual(computeItemMargin({ ...blackberries, retailPrice: null }), { kind: 'none' });
  assert.deepEqual(computeItemMargin({ ...blackberries, retailPrice: 0 }), { kind: 'none' });
  assert.deepEqual(
    computeItemMargin({
      ...blackberries,
      receiveCaseCost: null,
      unitCost: 0,
    }),
    { kind: 'none' }
  );
});

test('Negative margin is a signed value and below target', () => {
  const result = computeItemMargin({
    ...blackberries,
    retailPrice: 3,
  });
  assert.equal(result.kind, 'value');
  if (result.kind !== 'value') return;
  assert.ok(result.marginPct < 0);
  assert.ok(result.profitPerUnit < 0);
  assert.equal(result.belowTarget, true);
  assert.match(formatMarginPct(result.marginPct), /^-\d+\.\d%$/);
});

test('Below-target flag uses unrounded margin, custom target, and 0.4 fallback', () => {
  const below = computeItemMargin(blackberries);
  assert.equal(below.kind, 'value');
  if (below.kind !== 'value') return;
  assert.equal(below.belowTarget, true);

  const atTarget = computeItemMargin({
    receiveCaseCost: 36,
    receivePackSize: 10,
    casePackSize: 10,
    splitFactor: 1,
    yieldMultiplier: 1,
    unitCost: 3.6,
    retailPrice: 6,
    targetMargin: 0.4,
  });
  assert.equal(atTarget.kind, 'value');
  if (atTarget.kind !== 'value') return;
  assert.equal(atTarget.marginPct, 40);
  assert.equal(atTarget.belowTarget, false);

  const above = computeItemMargin({
    receiveCaseCost: 30,
    receivePackSize: 10,
    casePackSize: 10,
    splitFactor: 1,
    yieldMultiplier: 1,
    unitCost: 3,
    retailPrice: 6,
    targetMargin: 0.4,
  });
  assert.equal(above.kind, 'value');
  if (above.kind !== 'value') return;
  assert.equal(above.belowTarget, false);

  const custom = computeItemMargin({ ...blackberries, targetMargin: 0.3 });
  assert.equal(custom.kind, 'value');
  if (custom.kind !== 'value') return;
  assert.equal(custom.targetMargin, 0.3);
  assert.equal(custom.belowTarget, false);

  const missingTarget = computeItemMargin({ ...blackberries, targetMargin: null });
  assert.equal(missingTarget.kind, 'value');
  if (missingTarget.kind !== 'value') return;
  assert.equal(missingTarget.targetMargin, 0.4);
  assert.equal(missingTarget.belowTarget, true);

  const zeroTarget = computeItemMargin({ ...blackberries, targetMargin: 0 });
  assert.equal(zeroTarget.kind, 'value');
  if (zeroTarget.kind !== 'value') return;
  assert.equal(zeroTarget.targetMargin, 0.4);
  assert.equal(zeroTarget.belowTarget, true);
});

test('Inventory mobile card adds a Margin cell; desktop table headers stay unchanged', () => {
  const grid = readFileSync('components/features/inventory/InventoryDataGrid.tsx', 'utf8');
  assert.match(grid, /computeItemMargin/);
  assert.match(grid, />Margin<\/dt>/);
  const cardStart = grid.indexOf('function CatalogItemCard');
  const cardEnd = grid.indexOf('export function InventoryDataGrid');
  const card = grid.slice(cardStart, cardEnd);
  assert.match(card, />Margin<\/dt>/);
  assert.match(card, /text-rose-300/);
  assert.match(card, /text-emerald-400/);
  const tableStart = grid.indexOf('<ScrollTable className="hidden md:block">');
  const table = grid.slice(tableStart);
  assert.equal(table.includes('Margin'), false);
  assert.match(table, /Shelf life/);
});
