import test from 'node:test';
import assert from 'node:assert/strict';
import type { CatalogUnitRecord } from '@/lib/domains/catalog/unitCatalog';
import { formatCad, roundCad } from '@/lib/utils/money';
import {
  assertUnitPickersAligned,
  invoiceLineUnitPickerOptions,
  pricingYieldUnitPickerOptions,
  receiveScreenUnitPickerOptions,
} from '@/lib/domains/receiving/unitPickers';
import {
  KG_PER_LB,
  conversionFactor,
  crossTypeConversionMessage,
  floorPriceAtMargin,
  perPieceUnitCost,
  pricePerMeasure,
  sellableMeasureLabel,
  sellableUnitCount,
  unitCostChangeWarning,
  validateYieldInputs,
  yieldFactorMessage,
} from '@/lib/domains/receiving/units';

const CLEMENTINES_PACK_COST = 58.25;

test('15KG CLEMENTINES (TONY DEODATO & SONS): per unit, per kg, and per lb with 35% and 40% floors', () => {
  const perUnit = pricePerMeasure({
    caseCost: CLEMENTINES_PACK_COST,
    packSize: 15,
    multiplier: 1,
    splitFactor: 1,
    packUnit: 'units',
    yieldUnit: 'units',
  });
  assert.ok(perUnit);
  assert.equal(perUnit.sellableUnits, 15);
  assert.equal(formatCad(perUnit.perSellable.unitCost), formatCad(roundCad(CLEMENTINES_PACK_COST / 15)));
  assert.equal(formatCad(perUnit.perSellable.unitCost), '$3.88');
  assert.equal(perUnit.perSellable.floor35, floorPriceAtMargin(CLEMENTINES_PACK_COST / 15, '35'));
  assert.equal(perUnit.perSellable.floor40, floorPriceAtMargin(CLEMENTINES_PACK_COST / 15, '40'));
  assert.equal(formatCad(perUnit.perSellable.floor35), '$5.97');
  assert.equal(formatCad(perUnit.perSellable.floor40), '$6.47');
  assert.equal(perUnit.perKg, null);
  assert.equal(perUnit.perLb, null);

  const perKg = pricePerMeasure({
    caseCost: CLEMENTINES_PACK_COST,
    packSize: 15,
    multiplier: 1,
    splitFactor: 1,
    packUnit: 'kg',
    yieldUnit: 'kg',
  });
  assert.ok(perKg);
  assert.equal(formatCad(perKg.perSellable.unitCost), '$3.88');
  assert.equal(formatCad(perKg.perKg?.unitCost), '$3.88');
  assert.equal(formatCad(perKg.perKg?.floor35), '$5.97');
  assert.equal(formatCad(perKg.perKg?.floor40), '$6.47');
  assert.equal(perKg.perKg?.floor35, roundCad((CLEMENTINES_PACK_COST / 15) / 0.65));
  assert.equal(perKg.perKg?.floor40, roundCad((CLEMENTINES_PACK_COST / 15) / 0.60));

  const kgToLb = conversionFactor('kg', 'lb');
  assert.ok(kgToLb);
  const perLb = pricePerMeasure({
    caseCost: CLEMENTINES_PACK_COST,
    packSize: 15,
    multiplier: kgToLb,
    splitFactor: 1,
    packUnit: 'kg',
    yieldUnit: 'lb',
  });
  assert.ok(perLb);
  const pounds = 15 / KG_PER_LB;
  assert.ok(Math.abs(perLb.sellableUnits - pounds) < 1e-9);
  assert.equal(formatCad(perLb.perSellable.unitCost), '$1.76');
  assert.equal(formatCad(perLb.perLb?.unitCost), '$1.76');
  assert.equal(perLb.perLb?.floor35, roundCad((CLEMENTINES_PACK_COST / pounds) / 0.65));
  assert.equal(perLb.perLb?.floor40, roundCad((CLEMENTINES_PACK_COST / pounds) / 0.60));
  assert.equal(formatCad(perLb.perKg?.unitCost), '$3.88');
});

test('pc prices per piece, and lb, quart, unit, kg, and each keep their labels and prices', () => {
  const caseCost = 24;
  const packSize = 12;
  const yieldDivisor = 2;
  const piece = perPieceUnitCost(caseCost, packSize, yieldDivisor);
  assert.equal(piece, caseCost / (packSize / yieldDivisor));
  assert.equal(formatCad(piece), '$4.00');

  const priced = pricePerMeasure({
    caseCost,
    packSize,
    multiplier: 1,
    splitFactor: yieldDivisor,
    packUnit: 'case',
    yieldUnit: 'pc',
  });
  assert.ok(priced);
  assert.equal(priced.sellableUnits, packSize / yieldDivisor);
  assert.equal(priced.perSellable.unitCost, piece);
  assert.equal(formatCad(priced.perSellable.unitCost), '$4.00');
  assert.equal(formatCad(priced.perSellable.floor35), formatCad(floorPriceAtMargin(piece ?? 0, '35')));
  assert.equal(formatCad(priced.perSellable.floor40), formatCad(floorPriceAtMargin(piece ?? 0, '40')));
  assert.equal(priced.perKg, null);
  assert.equal(priced.perLb, null);
  assert.equal(sellableMeasureLabel('pc'), 'piece');

  assert.equal(sellableMeasureLabel('lb'), 'lb');
  assert.equal(sellableMeasureLabel('lbs'), 'lb');
  assert.equal(sellableMeasureLabel('quart'), 'quart');
  assert.equal(sellableMeasureLabel('quarts'), 'quart');
  assert.equal(sellableMeasureLabel('units'), 'unit');
  assert.equal(sellableMeasureLabel('each'), 'unit');
  assert.equal(sellableMeasureLabel('kg'), 'kg');

  const perUnit = pricePerMeasure({
    caseCost: CLEMENTINES_PACK_COST,
    packSize: 15,
    multiplier: 1,
    splitFactor: 1,
    packUnit: 'units',
    yieldUnit: 'units',
  });
  assert.equal(formatCad(perUnit?.perSellable.unitCost), '$3.88');
  assert.equal(perUnit?.perKg, null);

  const perKg = pricePerMeasure({
    caseCost: CLEMENTINES_PACK_COST,
    packSize: 15,
    multiplier: 1,
    splitFactor: 1,
    packUnit: 'kg',
    yieldUnit: 'kg',
  });
  assert.equal(formatCad(perKg?.perSellable.unitCost), '$3.88');
  assert.equal(formatCad(perKg?.perKg?.unitCost), '$3.88');
  assert.equal(formatCad(perKg?.perLb?.unitCost), '$1.76');

  const perLb = pricePerMeasure({
    caseCost: CLEMENTINES_PACK_COST,
    packSize: 15,
    multiplier: 1,
    splitFactor: 1,
    packUnit: 'lb',
    yieldUnit: 'lb',
  });
  assert.equal(formatCad(perLb?.perSellable.unitCost), '$3.88');
  assert.equal(formatCad(perLb?.perLb?.unitCost), '$3.88');

  assert.equal(
    pricePerMeasure({
      caseCost,
      packSize,
      multiplier: 1,
      splitFactor: yieldDivisor,
      packUnit: 'kg',
      yieldUnit: 'pc',
    }),
    null
  );
});

test('15 kg × 1000 ÷ 100 g sells 150 units', () => {
  assert.equal(sellableUnitCount(15, 1000, 100), 150);
  const quote = pricePerMeasure({
    caseCost: CLEMENTINES_PACK_COST,
    packSize: 15,
    multiplier: 1000,
    splitFactor: 100,
    packUnit: 'kg',
    yieldUnit: 'g',
  });
  assert.ok(quote);
  assert.equal(quote.sellableUnits, 150);
  assert.equal(formatCad(quote.perSellable.unitCost), formatCad(CLEMENTINES_PACK_COST / 150));
  assert.equal(formatCad(quote.perKg?.unitCost), '$3.88');
});

test('within-type conversions and cross-type rejection', () => {
  assert.equal(conversionFactor('kg', 'g'), 1000);
  assert.equal(conversionFactor('g', 'kg'), 0.001);
  assert.equal(conversionFactor('lb', 'oz'), 16);
  assert.equal(conversionFactor('oz', 'lb'), 1 / 16);
  assert.equal(conversionFactor('kg', 'lb'), 1 / KG_PER_LB);
  assert.equal(conversionFactor('lb', 'kg'), KG_PER_LB);
  assert.equal(conversionFactor('L', 'ml'), 1000);
  assert.equal(conversionFactor('ml', 'L'), 0.001);
  assert.equal(conversionFactor('quart', 'ml'), 946.352946);
  assert.equal(conversionFactor('pint', 'ml'), 473.176473);
  assert.equal(conversionFactor('dozen', 'each'), 12);
  assert.equal(conversionFactor('dozen', 'units'), 12);
  assert.equal(conversionFactor('each', 'units'), 1);
  assert.equal(conversionFactor('kg', 'ml'), null);
  assert.equal(conversionFactor('bunch', 'each'), null);
  assert.match(crossTypeConversionMessage('kg', 'ml') ?? '', /Cannot convert kg to ml/);
  assert.equal(crossTypeConversionMessage('kg', 'g'), null);
  assert.match(validateYieldInputs({
    packSize: 15,
    multiplier: 1000,
    splitFactor: 100,
    packUnit: 'kg',
    yieldUnit: 'ml',
  }) ?? '', /Cannot convert kg to ml/);
});

test('yield factors reject zero, negative, and non-finite values', () => {
  for (const value of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    assert.match(yieldFactorMessage('Pack size', value) ?? '', /Pack size must be a finite number greater than 0/);
    assert.match(yieldFactorMessage('Multiplier', value) ?? '', /Multiplier must be a finite number greater than 0/);
    assert.match(yieldFactorMessage('Split factor', value) ?? '', /Split factor must be a finite number greater than 0/);
    assert.equal(sellableUnitCount(value, 1, 1), 0);
    assert.equal(sellableUnitCount(15, value, 1), 0);
    assert.equal(sellableUnitCount(15, 1, value), 0);
  }
  assert.equal(validateYieldInputs({ packSize: 15, multiplier: 1, splitFactor: 1, packUnit: 'kg', yieldUnit: 'kg' }), null);
});

test('unit cost warning when the new cost moves more than 50%', () => {
  assert.equal(unitCostChangeWarning(4, 6), null);
  assert.equal(unitCostChangeWarning(4, 4 * 1.5), null);
  const warning = unitCostChangeWarning(4, 4 * 1.5 + 0.01);
  assert.match(warning ?? '', /more than 50%/);
  assert.match(warning ?? '', /Confirm to save/);
  assert.equal(unitCostChangeWarning(0, 9), null);
  assert.equal(unitCostChangeWarning(Number.NaN, 9), null);
});

const sampleCatalog: CatalogUnitRecord[] = [
  {
    id: '1',
    name: 'Each',
    abbreviation: 'each',
    dimension: 'count',
    factorToBase: 1,
    archived: false,
  },
  {
    id: '2',
    name: 'Pound',
    abbreviation: 'lb',
    dimension: 'weight',
    factorToBase: 453.592,
    archived: false,
  },
];

test('pricing, receive, and invoice unit pickers stay identical', () => {
  assert.equal(assertUnitPickersAligned(sampleCatalog), true);
  const pricing = pricingYieldUnitPickerOptions(sampleCatalog).map((row) => row.value);
  const receive = receiveScreenUnitPickerOptions(sampleCatalog).map((row) => row.value);
  const invoice = invoiceLineUnitPickerOptions(sampleCatalog).map((row) => row.value);
  assert.deepEqual(pricing, receive);
  assert.deepEqual(receive, invoice);
});