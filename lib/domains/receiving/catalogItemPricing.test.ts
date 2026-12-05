import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyPresetMarginToUnitPrice,
  displayedCustomFloorAfterRefresh,
  enforcePriceGuardForCommitLine,
  formatUnitPriceFromCase,
  grossMarginPercent,
  parseCatalogPriceInput,
  priceJumpGuardApplies,
  saveCatalogPricing,
  syncCustomPriceSurfaces,
  UnitCostConfirmRequiredError,
} from '@/lib/domains/receiving/catalogItemPricing';
import { replaceCatalogLevel } from '@/lib/domains/inventory/inventoryCatalog';

test('parseCatalogPriceInput rejects invalid and empty', () => {
  assert.equal(parseCatalogPriceInput(''), null);
  assert.equal(parseCatalogPriceInput('abc'), null);
  assert.equal(parseCatalogPriceInput('3.5'), 3.5);
});

test('preset 40%: unit = cost / 0.60 only', () => {
  const unitPrice = applyPresetMarginToUnitPrice({ mode: '40', unitCost: 2.1 });
  assert.equal(unitPrice, '3.50');
  assert.equal(grossMarginPercent(3.5, 2.1), 40);
});

test('unit from case: case ÷ sellable (pack ÷ split)', () => {
  assert.equal(formatUnitPriceFromCase(35, 40, 4), '3.50');
  assert.equal(formatUnitPriceFromCase(3.5, 1, 1), '3.50');
});

test('custom floor stays on the typed price when the catalog row refreshes', () => {
  assert.equal(
    displayedCustomFloorAfterRefresh({
      userEditedCustom: true,
      typedFloor: '9.99',
      caseDerivedFloor: '5.97',
    }),
    '9.99'
  );
  assert.equal(
    displayedCustomFloorAfterRefresh({
      userEditedCustom: false,
      typedFloor: '9.99',
      caseDerivedFloor: '5.97',
    }),
    '5.97'
  );
});

test('saving a custom price replaces the inventory list row immediately', () => {
  const rows = [
    { productId: 'clementines', retailPrice: 5.97 },
    { productId: 'other', retailPrice: 2 },
  ];
  const next = replaceCatalogLevel(rows, { productId: 'clementines', retailPrice: 9.99 });
  assert.equal(next[0]?.retailPrice, 9.99);
  assert.equal(next[1]?.retailPrice, 2);
  assert.equal(rows[0]?.retailPrice, 5.97);
});

test('custom price updates item settings and the inventory list without a refresh', () => {
  const rows = [
    { productId: 'clementines', retailPrice: 5.97 },
    { productId: 'other', retailPrice: 2 },
  ];
  const synced = syncCustomPriceSurfaces({
    rows,
    saved: { productId: 'clementines', retailPrice: 9.99 },
    caseDerivedFloor: '5.97',
  });
  assert.equal(synced.settingsFloor, '9.99');
  assert.equal(synced.rows[0]?.retailPrice, 9.99);
  assert.equal(synced.rows[1]?.retailPrice, 2);
  assert.equal(rows[0]?.retailPrice, 5.97);
});

test('409 confirmRequired prompts once and resubmits with confirmation', async () => {
  const calls: boolean[] = [];
  const saved = await saveCatalogPricing({
    save: async (confirmUnitCostChange) => {
      calls.push(confirmUnitCostChange);
      if (!confirmUnitCostChange) {
        throw new UnitCostConfirmRequiredError(
          'Unit cost changes by more than 50% ($4.00 to $10.00). Confirm to save this price.'
        );
      }
      return { retailPrice: 9.99 };
    },
    confirm: (message) => message.includes('more than 50%'),
  });
  assert.deepEqual(calls, [false, true]);
  assert.equal(saved.retailPrice, 9.99);
});

test('declining the unit-cost confirm does not send a second save', async () => {
  let calls = 0;
  await assert.rejects(
    () =>
      saveCatalogPricing({
        save: async () => {
          calls += 1;
          throw new UnitCostConfirmRequiredError('Confirm to save this price.');
        },
        confirm: () => false,
      }),
    (error: unknown) => error instanceof UnitCostConfirmRequiredError
  );
  assert.equal(calls, 1);
});

test('the price-jump guard ignores a missing, zero, or new-item prior cost', () => {
  assert.equal(priceJumpGuardApplies(null), false);
  assert.equal(priceJumpGuardApplies(undefined), false);
  assert.equal(priceJumpGuardApplies(0), false);
  assert.equal(priceJumpGuardApplies(Number.NaN), false);
  assert.equal(priceJumpGuardApplies(-1), false);
  assert.equal(priceJumpGuardApplies(5), true);
  assert.equal(enforcePriceGuardForCommitLine({ createNew: true, priorReceiveCaseCost: 5 }), false);
  assert.equal(enforcePriceGuardForCommitLine({ createNew: false, priorReceiveCaseCost: null }), false);
  assert.equal(enforcePriceGuardForCommitLine({ createNew: false, priorReceiveCaseCost: 0 }), false);
  assert.equal(enforcePriceGuardForCommitLine({ createNew: false, priorReceiveCaseCost: 5 }), true);
});
