import assert from 'node:assert/strict';
import test from 'node:test';
import { guardLotUnitCost, resolveSafeReceivingUnitCost } from '@/lib/domains/receiving/unitCostGuard';

test('normalizes caseCost on existing 24-pack SKU', () => {
  const result = resolveSafeReceivingUnitCost({
    caseCost: 67.5,
    packSize: 1,
    casePackSize: 1,
    existingCasePackSize: 24,
    existingStandardCost: 2.8125,
    existingReceiveCaseCost: 67.5,
  });
  assert.equal(result.unitCost, 2.8125);
  assert.equal(result.effectiveCasePackSize, 24);
  assert.equal(result.normalizedFromCaseCost, true);
  assert.equal(result.reason, 'normalized_case_cost_to_unit_cost');
});

test('leaves legitimate single-unit SKU untouched', () => {
  const result = resolveSafeReceivingUnitCost({
    caseCost: 3.5,
    packSize: 1,
    casePackSize: 1,
    existingCasePackSize: 1,
    existingStandardCost: 3.25,
    existingReceiveCaseCost: 3.5,
  });
  assert.equal(result.unitCost, 3.5);
  assert.equal(result.normalizedFromCaseCost, false);
  assert.equal(result.deviationFlagged, false);
});

test('leaves legitimate 20% price increase untouched', () => {
  const result = resolveSafeReceivingUnitCost({
    caseCost: 3.6,
    packSize: 12,
    casePackSize: 12,
    existingCasePackSize: 12,
    existingStandardCost: 0.3,
    existingReceiveCaseCost: 3.0,
  });
  assert.equal(result.unitCost, 0.3);
  assert.equal(result.normalizedFromCaseCost, false);
  assert.equal(result.deviationFlagged, false);
});

test('flags >=5x unit cost spike without throwing', () => {
  const result = resolveSafeReceivingUnitCost({
    caseCost: 50,
    packSize: 1,
    casePackSize: 1,
    existingCasePackSize: 1,
    existingStandardCost: 2,
    existingReceiveCaseCost: null,
  });
  assert.equal(result.normalizedFromCaseCost, false);
  assert.equal(result.deviationFlagged, true);
});

test('guardLotUnitCost normalizes case cost on multi-pack SKU', () => {
  const result = guardLotUnitCost({
    unitCost: 67.5,
    existingStandardCost: 2.8125,
    existingCasePackSize: 24,
    existingReceiveCaseCost: 67.5,
  });
  assert.equal(result.unitCost, 2.8125);
  assert.equal(result.normalizedFromCaseCost, true);
});

test('guardLotUnitCost leaves legitimate small-pack unit cost undivided', () => {
  const result = guardLotUnitCost({
    unitCost: 2.5,
    existingStandardCost: 2.5,
    existingCasePackSize: 4,
    existingReceiveCaseCost: 2.8,
  });
  assert.equal(result.unitCost, 2.5);
  assert.equal(result.normalizedFromCaseCost, false);
  assert.equal(result.deviationFlagged, false);
});

test('resolveSafeReceivingUnitCost leaves legitimate small-pack unit cost undivided', () => {
  const result = resolveSafeReceivingUnitCost({
    caseCost: 2.5,
    packSize: 1,
    casePackSize: 1,
    existingCasePackSize: 4,
    existingStandardCost: 2.5,
    existingReceiveCaseCost: 2.8,
  });
  assert.equal(result.unitCost, 2.5);
  assert.equal(result.normalizedFromCaseCost, false);
  assert.equal(result.deviationFlagged, false);
});