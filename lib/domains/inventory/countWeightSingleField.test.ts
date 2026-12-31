import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';
import type { CatalogUnitRecord } from '@/lib/domains/catalog/unitCatalog';
import { pricingSaveBlockReason } from '@/lib/domains/receiving/pricingUnits';

const catalog: CatalogUnitRecord[] = [
  { id: 'unit-seed-each', name: 'Each', abbreviation: 'each', dimension: 'count', factorToBase: 1, archived: false },
  { id: 'unit-seed-case', name: 'Case', abbreviation: 'case', dimension: 'container', factorToBase: 1, archived: false },
  { id: 'unit-seed-lb', name: 'Pound', abbreviation: 'lb', dimension: 'weight', factorToBase: 453.592, archived: false },
  { id: 'unit-seed-kg', name: 'Kilogram', abbreviation: 'kg', dimension: 'weight', factorToBase: 1000, archived: false },
  { id: 'unit-seed-ml', name: 'Milliliter', abbreviation: 'ml', dimension: 'volume', factorToBase: 1, archived: false },
];

const CASE_TO_LB =
  'Cannot convert case to lb. Pack size and split units must be the same measure type (weight, volume, or count).';
const KG_TO_ML =
  'Cannot convert kg to ml. Pack size and split units must be the same measure type (weight, volume, or count).';

function saveReason(
  packUnit: string,
  yieldUnit: string,
  extra: { countWeightFactor?: number | null; countWeightPrompt?: boolean } = {}
) {
  return pricingSaveBlockReason({
    catalogReady: true,
    loadError: null,
    packSize: 1,
    multiplier: 1,
    splitFactor: 1,
    packUnit,
    yieldUnit,
    catalog,
    ...extra,
  });
}

test('count/weight prompt asks for the missing conversion and keeps volume text', () => {
  assert.equal(
    saveReason('case', 'lb', { countWeightPrompt: true }),
    'Enter how many lb are in 1 case.'
  );
  assert.equal(
    saveReason('lb', 'each', { countWeightPrompt: true }),
    'Enter how many each are in 1 lb.'
  );
  assert.equal(saveReason('case', 'lb', { countWeightPrompt: true, countWeightFactor: 11 }), null);
  assert.equal(saveReason('each', 'lb', { countWeightPrompt: true, countWeightFactor: 1 }), null);
  assert.equal(saveReason('kg', 'ml', { countWeightPrompt: true }), KG_TO_ML);
});

test('without the prompt flag a count/weight pair still returns the current cross-type text', () => {
  assert.equal(saveReason('case', 'lb'), CASE_TO_LB);
});

test('Item Settings uses the single conversion field and YieldPackInputs still has Multiply by', () => {
  const modal = readFileSync('components/features/inventory/ItemSettingsModal.tsx', 'utf8');
  const yieldPack = readFileSync('components/ui/YieldPackInputs.tsx', 'utf8');
  assert.equal(modal.includes('CountWeightConversionField'), false);
  assert.equal(modal.includes('afterYieldPack'), false);
  assert.equal(existsSync('components/features/inventory/CountWeightConversionField.tsx'), false);
  assert.match(yieldPack, /conversionField != null/);
  assert.match(yieldPack, /label="Multiply by"/);
  assert.match(yieldPack, /onMultiplier != null/);
});
