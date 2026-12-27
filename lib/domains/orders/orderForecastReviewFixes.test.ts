import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  applyBuyForecastQueryToSettings,
  CODE_DEFAULT_ORDERING_SETTINGS,
  explicitBuyForecastOverridesFromSearchParams,
} from '@/lib/domains/orders/orderingSettings';
import { parseLegacyPoBodyQuantities } from '@/lib/domains/orders/openPoIncoming';
import { buyForecastQuerySchema } from '@/lib/security/schemas/buyForecast';

test('explicit buy-list query overrides include only supplied search params', () => {
  const emptyParams = new URLSearchParams();
  const emptyParsed = buyForecastQuerySchema.parse({});
  assert.equal(explicitBuyForecastOverridesFromSearchParams(emptyParams, emptyParsed), undefined);

  const safetyParams = new URLSearchParams('safetyDays=0');
  const safetyParsed = buyForecastQuerySchema.parse(Object.fromEntries(safetyParams));
  assert.deepEqual(explicitBuyForecastOverridesFromSearchParams(safetyParams, safetyParsed), {
    safetyStockDays: 0,
  });

  const mixedParams = new URLSearchParams('lookbackDays=10&leadTimeDays=0');
  const mixedParsed = buyForecastQuerySchema.parse(Object.fromEntries(mixedParams));
  assert.deepEqual(explicitBuyForecastOverridesFromSearchParams(mixedParams, mixedParsed), {
    velocityLookbackDays: 10,
    leadTimeDays: 0,
  });
});

test('ordering settings apply only explicit forecast overrides including zero', () => {
  const saved = {
    ...CODE_DEFAULT_ORDERING_SETTINGS,
    lookbackDays: 12,
    deliveryDays: 4,
    safetyDays: 3,
  };
  const untouched = applyBuyForecastQueryToSettings(saved, undefined);
  assert.equal(untouched.lookbackDays, 12);
  assert.equal(untouched.deliveryDays, 4);
  assert.equal(untouched.safetyDays, 3);

  const partial = applyBuyForecastQueryToSettings(saved, {
    leadTimeDays: 0,
    safetyStockDays: 0,
  });
  assert.equal(partial.lookbackDays, 12);
  assert.equal(partial.deliveryDays, 0);
  assert.equal(partial.safetyDays, 0);
});

test('legacy open PO body matches one product name and flags ambiguous matches', () => {
  const names = new Map<string, string>([
    ['p1', 'Roma'],
    ['p2', 'Cherry Roma'],
  ]);
  const matched = parseLegacyPoBodyQuantities('3 cases - Cherry Roma\n', ['p1', 'p2'], names);
  assert.equal(matched.quantities.p2, 3);
  assert.equal(matched.quantities.p1, undefined);
  assert.equal(matched.hasUnparsed, false);

  const nestedLine = parseLegacyPoBodyQuantities('3 cases - Roma\n', ['p1', 'p2'], names);
  assert.equal(nestedLine.quantities.p1, 3);
  assert.equal(nestedLine.quantities.p2, undefined);

  const ambiguousNames = new Map<string, string>([
    ['p1', 'Roma A'],
    ['p2', 'Roma B'],
  ]);
  const ambiguous = parseLegacyPoBodyQuantities(
    '3 cases - Roma A and Roma B\n',
    ['p1', 'p2'],
    ambiguousNames
  );
  assert.equal(ambiguous.quantities.p1, undefined);
  assert.equal(ambiguous.hasUnparsed, true);
});

test('buy-list GET forwards explicit overrides only', () => {
  const route = readFileSync('app/api/orders/buy-list/route.ts', 'utf8');
  assert.match(route, /explicitBuyForecastOverridesFromSearchParams/);
  assert.doesNotMatch(route, /resolveBuyForecastConfig/);
});

test('BuyList drops unused supplierMail imports and resets forecast on settings save', () => {
  const buyList = readFileSync('components/features/orders/BuyList.tsx', 'utf8');
  assert.doesNotMatch(buyList, /orderLine,/);
  assert.doesNotMatch(buyList, /purchaseOrderRecipientForSupplier,/);
  assert.match(
    buyList,
    /onSaved=\{\(\) => \{[\s\S]*forecastTouched\.current = false[\s\S]*replaceFromBuyList\(forecastRef\.current\)/
  );
});

test('purchase orders save through hook with lineQuantities and clean bodies', () => {
  const hook = readFileSync('components/features/orders/usePurchaseOrders.ts', 'utf8');
  assert.match(hook, /lineQuantities/);
  assert.match(hook, /orderLine\(row\)\)\.join/);
  assert.doesNotMatch(hook, /\\t\$\{row\.productId\}/);

  const buyList = readFileSync('components/features/orders/BuyList.tsx', 'utf8');
  assert.match(buyList, /saveRows\(/);
  assert.doesNotMatch(buyList, /saveRowsWithQuantities/);
});