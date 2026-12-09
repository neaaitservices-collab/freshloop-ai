import assert from 'node:assert/strict';
import test from 'node:test';
import {
  bomLinesMatchSubmission,
  carryUnchangedBomFields,
  formatBomIngredientOptionLabel,
  ingredientLineQuantityIssues,
  mergeAndPreselectBomIngredients,
  type BomIngredientOption,
} from '@/lib/domains/manufacturing/bomIngredientOptions';

function option(
  id: string,
  name: string,
  overrides: Partial<BomIngredientOption> = {},
): BomIngredientOption {
  return {
    id,
    name,
    department: 'PRODUCE',
    unitType: 'UNIT',
    standardCost: 2,
    retailPrice: 4,
    prepOnHand: 12,
    prepLocationName: 'Kitchen Prep',
    inPrepStock: true,
    zeroPrep: false,
    inactive: false,
    filtered: false,
    ...overrides,
  };
}

const butter = option('butter', 'BUTTER ISIGNY BARATTE GROS SEL 20 X 25');
const lemons = option('lemons', 'LEMONS 88', { prepOnHand: 12 });

test('a saved product that is already stocked is preselected, not the first option', () => {
  const merged = mergeAndPreselectBomIngredients({
    stockedOptions: [butter, lemons],
    savedLines: [{ productId: lemons.id }],
    resolvedById: new Map([
      [butter.id, butter],
      [lemons.id, lemons],
    ]),
  });

  assert.equal(merged.lines[0]?.productId, lemons.id);
  assert.equal(merged.lines[0]?.resolvable, true);
  assert.notEqual(merged.lines[0]?.productId, merged.options[0]?.id);
  assert.equal(
    formatBomIngredientOptionLabel(lemons),
    'LEMONS 88 · 12 in Kitchen Prep',
  );
});

test('a saved product missing from the stocked list is appended and preselected', () => {
  const saved = option('lemons', 'LEMONS 88', {
    prepOnHand: 0,
    inPrepStock: false,
    zeroPrep: true,
    inactive: true,
    filtered: true,
  });
  const merged = mergeAndPreselectBomIngredients({
    stockedOptions: [butter],
    savedLines: [{ productId: saved.id }],
    resolvedById: new Map([[saved.id, saved]]),
  });

  assert.deepEqual(
    merged.options.map((row) => row.id),
    [butter.id, saved.id],
  );
  assert.equal(merged.lines[0]?.productId, saved.id);
  assert.equal(merged.lines[0]?.resolvable, true);
  assert.equal(
    formatBomIngredientOptionLabel(saved),
    'LEMONS 88 · 0 in prep · inactive, filtered',
  );
});

test('an unresolvable saved product stays blank instead of the first option', () => {
  const merged = mergeAndPreselectBomIngredients({
    stockedOptions: [butter],
    savedLines: [{ productId: 'missing-product' }, { productId: '  ' }],
    resolvedById: new Map([[butter.id, butter]]),
  });

  assert.deepEqual(merged.lines, [
    { productId: '', resolvable: false },
    { productId: '', resolvable: false },
  ]);
  assert.deepEqual(
    merged.options.map((row) => row.id),
    [butter.id],
  );
  assert.notEqual(merged.lines[0]?.productId, butter.id);
});

test('unchanged BOM submissions match product, quantity, and unit', () => {
  const existing = [
    { ingredientProductId: 'lemons', quantityRequired: 1, unit: 'UNIT' },
    { ingredientProductId: 'herb', quantityRequired: 2.5, unit: 'LBS' },
  ];
  assert.equal(
    bomLinesMatchSubmission(existing, [
      { productId: 'herb', quantity: 2.5, unit: 'LBS' },
      { productId: 'lemons', quantity: 1, unit: 'UNIT' },
    ]),
    true,
  );
  assert.equal(
    bomLinesMatchSubmission(existing, [
      { productId: 'butter', quantity: 1, unit: 'UNIT' },
      { productId: 'herb', quantity: 2.5, unit: 'LBS' },
    ]),
    false,
  );
  assert.equal(
    bomLinesMatchSubmission(existing, [
      { productId: 'lemons', quantity: 2, unit: 'UNIT' },
      { productId: 'herb', quantity: 2.5, unit: 'LBS' },
    ]),
    false,
  );
  assert.equal(
    bomLinesMatchSubmission(existing, [
      { productId: 'lemons', quantity: 1, unit: 'LBS' },
      { productId: 'herb', quantity: 2.5, unit: 'LBS' },
    ]),
    false,
  );
});

test('blank and zero quantities name the line instead of being dropped', () => {
  assert.deepEqual(
    ingredientLineQuantityIssues([
      { quantity: 2 },
      { quantity: '' },
      { quantity: 0 },
      { quantity: -1 },
    ]),
    [
      { index: 1, message: 'Line 2 needs a quantity greater than zero.' },
      { index: 2, message: 'Line 3 needs a quantity greater than zero.' },
      { index: 3, message: 'Line 4 needs a quantity greater than zero.' },
    ],
  );
  assert.deepEqual(ingredientLineQuantityIssues([{ quantity: 0.5 }]), []);
  assert.equal(ingredientLineQuantityIssues([{ quantity: Number.NaN }])[0]?.index, 0);
});

test('a rewritten BOM keeps notes and allowVariance only for an unchanged product', () => {
  assert.deepEqual(
    carryUnchangedBomFields(
      [
        { ingredientProductId: 'lemons', allowVariance: false, notes: 'keep-lemons' },
        { ingredientProductId: 'herb', allowVariance: true, notes: 'keep-herb' },
      ],
      [
        { productId: 'lemons', quantity: 4, unit: 'UNIT' },
        { productId: 'butter', quantity: 1, unit: 'UNIT' },
      ],
    ),
    [
      {
        productId: 'lemons',
        quantity: 4,
        unit: 'UNIT',
        allowVariance: false,
        notes: 'keep-lemons',
      },
      { productId: 'butter', quantity: 1, unit: 'UNIT' },
    ],
  );
});
