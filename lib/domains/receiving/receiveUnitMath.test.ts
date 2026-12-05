import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CatalogUnitRecord } from '@/lib/domains/catalog/unitCatalog';
import {
  casesReceivedFromInvoiceLine,
  convertQuantityBetweenUnits,
  ReceiveUnitMismatchError,
  sellableUnitsPerCaseFromCatalog,
} from '@/lib/domains/receiving/receiveUnitMath';

const catalog: CatalogUnitRecord[] = [
  { id: 'g', name: 'Gram', abbreviation: 'g', dimension: 'weight', factorToBase: 1, archived: false },
  { id: 'kg', name: 'Kilogram', abbreviation: 'kg', dimension: 'weight', factorToBase: 1000, archived: false },
  { id: 'lb', name: 'Pound', abbreviation: 'lb', dimension: 'weight', factorToBase: 453.592, archived: false },
  { id: 'ml', name: 'Milliliter', abbreviation: 'ml', dimension: 'volume', factorToBase: 1, archived: false },
  { id: 'L', name: 'Liter', abbreviation: 'L', dimension: 'volume', factorToBase: 1000, archived: false },
  { id: 'each', name: 'Each', abbreviation: 'each', dimension: 'count', factorToBase: 1, archived: false },
  { id: 'pc', name: 'Piece', abbreviation: 'pc', dimension: 'count', factorToBase: 1, archived: false },
  { id: 'bag', name: 'Bag', abbreviation: 'bag', dimension: 'container', factorToBase: 1, archived: false },
  { id: 'case', name: 'Case', abbreviation: 'case', dimension: 'container', factorToBase: 1, archived: false },
];

test('BAG 1x10lb yields 1.00 cases', () => {
  const cases = casesReceivedFromInvoiceLine({
    quantity: 1,
    quantityUnitAbbrev: 'bag',
    packSize: 10,
    packUnitAbbrev: 'lb',
    yieldUnitAbbrev: 'lb',
    yieldMultiplier: 1,
    splitFactor: 1,
    units: catalog,
  });
  assert.equal(cases, 1);
  const sellable = sellableUnitsPerCaseFromCatalog({
    packSize: 10,
    packUnitAbbrev: 'lb',
    yieldUnitAbbrev: 'lb',
    yieldMultiplier: 1,
    splitFactor: 1,
    units: catalog,
  });
  assert.equal(sellable, 10);
});

test('PC 4.775 pack split 2 yields sellable units', () => {
  const sellable = sellableUnitsPerCaseFromCatalog({
    packSize: 4.775,
    packUnitAbbrev: 'pc',
    yieldUnitAbbrev: 'each',
    yieldMultiplier: 1,
    splitFactor: 2,
    units: catalog,
  });
  assert.ok(Math.abs(sellable - 2.3875) < 0.0001);
});

test('3 kg converts to about 6.61 lb', () => {
  const lb = convertQuantityBetweenUnits({
    quantity: 3,
    fromAbbrev: 'kg',
    toAbbrev: 'lb',
    units: catalog,
  });
  assert.ok(Math.abs(lb - 6.613867) < 0.01);
});

test('2 L on a lb yield item is blocked', () => {
  assert.throws(
    () =>
      convertQuantityBetweenUnits({
        quantity: 2,
        fromAbbrev: 'L',
        toAbbrev: 'lb',
        units: catalog,
      }),
    ReceiveUnitMismatchError
  );
});