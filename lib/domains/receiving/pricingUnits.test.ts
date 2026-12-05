import test from 'node:test';
import assert from 'node:assert/strict';
import type { CatalogUnitRecord } from '@/lib/domains/catalog/unitCatalog';
import {
  PRICING_UNIT_REQUIRED,
  catalogRecordsFromPickerOptions,
  pricingDimensionsCompatible,
  pricingSaveBlockReason,
  pricingUnitsIssue,
  resolveStoredCatalogUnit,
} from '@/lib/domains/receiving/pricingUnits';

const catalog: CatalogUnitRecord[] = [
  { id: 'unit-seed-each', name: 'Each', abbreviation: 'each', dimension: 'count', factorToBase: 1, archived: false },
  { id: 'unit-seed-pc', name: 'Piece', abbreviation: 'pc', dimension: 'count', factorToBase: 1, archived: false },
  { id: 'unit-seed-case', name: 'Case', abbreviation: 'case', dimension: 'container', factorToBase: 1, archived: false },
  { id: 'unit-seed-kg', name: 'Kilogram', abbreviation: 'kg', dimension: 'weight', factorToBase: 1000, archived: false },
  { id: 'unit-seed-g', name: 'Gram', abbreviation: 'g', dimension: 'weight', factorToBase: 1, archived: false },
  { id: 'unit-seed-l', name: 'Liter', abbreviation: 'L', dimension: 'volume', factorToBase: 1000, archived: false },
  { id: 'unit-seed-ml', name: 'Milliliter', abbreviation: 'ml', dimension: 'volume', factorToBase: 1, archived: false },
  { id: 'unit-seed-old', name: 'Retired', abbreviation: 'old', dimension: 'count', factorToBase: 1, archived: true },
];

test('stored ids, names, and legacy codes resolve onto the live catalog', () => {
  assert.equal(resolveStoredCatalogUnit('unit-seed-pc', catalog)?.abbreviation, 'pc');
  assert.equal(resolveStoredCatalogUnit('Piece', catalog)?.id, 'unit-seed-pc');
  assert.equal(resolveStoredCatalogUnit('UNITS', catalog)?.abbreviation, 'each');
  assert.equal(resolveStoredCatalogUnit('ea', catalog)?.abbreviation, 'each');
  assert.equal(resolveStoredCatalogUnit('cs', catalog)?.abbreviation, 'case');
  assert.equal(resolveStoredCatalogUnit('l', catalog)?.abbreviation, 'L');
  assert.equal(resolveStoredCatalogUnit('quart', catalog)?.abbreviation, 'L');
  assert.equal(resolveStoredCatalogUnit('old', catalog), null);
  assert.equal(resolveStoredCatalogUnit('keg', catalog), null);
  assert.equal(resolveStoredCatalogUnit('bunch', catalog), null);
  assert.equal(resolveStoredCatalogUnit('', catalog), null);
});

test('a selected catalog pair can save, and a stale or cross-type pair cannot', () => {
  assert.equal(
    pricingUnitsIssue({
      packSize: 1,
      multiplier: 1,
      splitFactor: 1,
      packUnit: 'case',
      yieldUnit: 'pc',
      catalog,
    }),
    null
  );
  assert.equal(
    pricingUnitsIssue({
      packSize: 1,
      multiplier: 1,
      splitFactor: 1,
      packUnit: 'Case',
      yieldUnit: 'units',
      catalog,
    }),
    null
  );
  assert.equal(
    pricingUnitsIssue({
      packSize: 1,
      multiplier: 1,
      splitFactor: 1,
      packUnit: 'unit-seed-case',
      yieldUnit: 'Piece',
      catalog,
    }),
    null
  );
  assert.equal(
    pricingUnitsIssue({
      packSize: 1,
      multiplier: 1,
      splitFactor: 1,
      packUnit: 'keg',
      yieldUnit: 'pc',
      catalog,
    }),
    PRICING_UNIT_REQUIRED
  );
  assert.match(
    pricingUnitsIssue({
      packSize: 1,
      multiplier: 1,
      splitFactor: 1,
      packUnit: 'kg',
      yieldUnit: 'ml',
      catalog,
    }) ?? '',
    /Cannot convert kg to ml/
  );
  assert.equal(pricingDimensionsCompatible('container', 'count'), true);
  assert.equal(pricingDimensionsCompatible('container', 'weight'), false);
  assert.match(
    pricingUnitsIssue({
      packSize: 0,
      multiplier: 1,
      splitFactor: 1,
      packUnit: 'case',
      yieldUnit: 'pc',
      catalog,
    }) ?? '',
    /Pack size must be a finite number greater than 0/
  );
});

test('save stays disabled with a reason until the catalog is loaded and both units resolve', () => {
  const base = {
    packSize: 1,
    multiplier: 1,
    splitFactor: 1,
    packUnit: 'case',
    yieldUnit: 'pc',
    catalog,
  };
  assert.equal(pricingSaveBlockReason({ ...base, catalogReady: false, loadError: null }), 'Loading the unit catalog…');
  assert.equal(
    pricingSaveBlockReason({ ...base, catalogReady: true, loadError: 'Unit catalog could not be loaded.' }),
    'Unit catalog could not be loaded.'
  );
  assert.equal(pricingSaveBlockReason({ ...base, catalogReady: true, loadError: null }), null);
  assert.equal(
    pricingSaveBlockReason({
      ...base,
      catalogReady: true,
      loadError: null,
      packUnit: '',
      yieldUnit: 'pc',
    }),
    PRICING_UNIT_REQUIRED
  );
});

test('picker options keep the catalog id so a stored id can resolve in the pricing tab', () => {
  const records = catalogRecordsFromPickerOptions([
    { id: 'unit-seed-each', value: 'each', label: 'Each (each)', dimension: 'count' },
  ]);
  assert.equal(resolveStoredCatalogUnit('unit-seed-each', records)?.abbreviation, 'each');
  assert.equal(resolveStoredCatalogUnit('Each', records)?.abbreviation, 'each');
});
