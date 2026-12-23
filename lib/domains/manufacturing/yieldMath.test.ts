import assert from 'node:assert/strict';
import test from 'node:test';
import { USDA_YIELD_PRESETS, findUsdaYieldPreset } from '@/lib/domains/catalog/usdaYieldPresets';
import {
  apLineCostFromEpQty,
  apQtyFromEpQty,
  normalizeYieldPct,
  resolveEffectiveYieldPct,
  trimLossPct,
  trueEpUnitCost,
  yieldPctFromApEpWeights,
} from '@/lib/domains/manufacturing/yieldMath';

test('ap/ep yield math: identity at 100%, null, undefined', () => {
  assert.equal(apQtyFromEpQty(10, 100), 10);
  assert.equal(apQtyFromEpQty(10, null), 10);
  assert.equal(apQtyFromEpQty(10, undefined), 10);
  assert.equal(trueEpUnitCost(1.4, 100), 1.4);
  assert.equal(trueEpUnitCost(1.4, null), 1.4);
  assert.equal(trueEpUnitCost(1.4, undefined), 1.4);
  assert.equal(normalizeYieldPct(null), 100);
  assert.equal(normalizeYieldPct(undefined), 100);
});

test('ap/ep yield math: avocado 74% costs and quantities', () => {
  assert.equal(trueEpUnitCost(1.4, 74), 1.8919);
  assert.equal(apQtyFromEpQty(10, 74), 13.513514);
  assert.equal(
    apLineCostFromEpQty({ epQty: 10, apUnitCost: 1.4, yieldPct: 74 }),
    13.513514 * 1.4
  );
});

test('ap/ep yield math: carrots 80% gross up 10 lb EP to 12.5 lb AP', () => {
  assert.equal(apQtyFromEpQty(10, 80), 12.5);
});

test('ap/ep yield math: clamping < 1 / > 100', () => {
  assert.equal(normalizeYieldPct(0.4), 1);
  assert.equal(normalizeYieldPct(140), 100);
  assert.equal(normalizeYieldPct(0), 100);
  assert.equal(normalizeYieldPct(Number.NaN), 100);
});

test('ap/ep yield math: trimLossPct', () => {
  assert.equal(trimLossPct(74), 26);
  assert.equal(trimLossPct(100), 0);
  assert.equal(trimLossPct(null), 0);
});

test('ap/ep yield math: yieldPctFromApEpWeights valid + invalid (ep > ap, 0)', () => {
  assert.equal(yieldPctFromApEpWeights(10, 7.4), 74);
  assert.equal(yieldPctFromApEpWeights(10, 11), null);
  assert.equal(yieldPctFromApEpWeights(0, 1), null);
  assert.equal(yieldPctFromApEpWeights(10, 0), null);
});

test('ap/ep yield math: resolveEffectiveYieldPct override precedence over catalog default', () => {
  assert.equal(
    resolveEffectiveYieldPct({ catalogYieldPct: 100, lineYieldPctOverride: 74 }),
    74
  );
  assert.equal(
    resolveEffectiveYieldPct({ catalogYieldPct: 80, lineYieldPctOverride: null }),
    80
  );
  assert.equal(resolveEffectiveYieldPct({ catalogYieldPct: null, lineYieldPctOverride: null }), 100);
});

test('ap/ep yield math: USDA_YIELD_PRESETS uniqueness & valid ranges', () => {
  const ids = USDA_YIELD_PRESETS.map((preset) => preset.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const preset of USDA_YIELD_PRESETS) {
    assert.ok(preset.yieldPct >= 1 && preset.yieldPct <= 100);
    assert.equal(findUsdaYieldPreset(preset.id)?.id, preset.id);
  }
  assert.equal(findUsdaYieldPreset('avocado-pitted-peeled')?.yieldPct, 74);
  assert.equal(findUsdaYieldPreset('carrots-peeled')?.yieldPct, 80);
  assert.equal(findUsdaYieldPreset('no-trim-as-purchased')?.yieldPct, 100);
});
