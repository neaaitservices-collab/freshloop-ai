import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { invoiceOcrResolutionsSchema } from '@/lib/security/schemas/invoiceOcr';
import {
  newItemMarginHint,
  newItemMissingFields,
  packMeasureUnitFromChoice,
  packUnitChoiceFromMeasure,
  reviewBlockedStatus,
  reviewReadyStatus,
} from '@/lib/domains/receiving/invoiceNewItemFields';
import { invoiceMatchResolutions } from '@/lib/domains/receiving/invoiceMatchChoice';

test('strict resolution schema accepts retail price, pack unit, and shelf life', () => {
  const parsed = invoiceOcrResolutionsSchema.safeParse({
    lines: [
      {
        index: 0,
        create_new: true,
        remember: true,
        department: 'DAIRY',
        retail_price: 5.99,
        pack_unit: 'EA',
        shelf_life_days: 8,
      },
    ],
  });
  assert.equal(parsed.success, true);
  if (parsed.success) {
    assert.equal(parsed.data.lines?.[0]?.retail_price, 5.99);
    assert.equal(parsed.data.lines?.[0]?.pack_unit, 'EA');
    assert.equal(parsed.data.lines?.[0]?.shelf_life_days, 8);
  }
  assert.equal(
    invoiceOcrResolutionsSchema.safeParse({
      lines: [{ index: 0, create_new: true, extra: 1 }],
    }).success,
    false
  );
});

test('pack unit chips map onto Product pack measure fields', () => {
  assert.equal(packMeasureUnitFromChoice('EA'), 'each');
  assert.equal(packMeasureUnitFromChoice('LB'), 'lb');
  assert.equal(packMeasureUnitFromChoice('KG'), 'kg');
  assert.equal(packMeasureUnitFromChoice('CS'), 'case');
  assert.equal(packMeasureUnitFromChoice('L'), 'L');
  assert.equal(packMeasureUnitFromChoice('ML'), 'ml');
  assert.equal(packMeasureUnitFromChoice('G'), 'g');
  assert.equal(packUnitChoiceFromMeasure('each'), 'EA');
  assert.equal(packUnitChoiceFromMeasure('lb'), 'LB');
});

test('margin hint uses 35 and 40 percent from unit cost', () => {
  assert.equal(newItemMarginHint(24), '35% $36.92 · 40% $40.00');
  assert.equal(newItemMarginHint(0), null);
});

test('create-new lines need name, department, and unit cost', () => {
  assert.deepEqual(
    newItemMissingFields({
      name: '2% Milk 4L',
      department: 'DAIRY',
      departmentAssumed: false,
      unitCost: 24,
      createNew: true,
    }),
    []
  );
  assert.deepEqual(
    newItemMissingFields({
      name: '2% Milk 4L',
      departmentAssumed: true,
      unitCost: 24,
      createNew: true,
    }),
    ['department']
  );
});

test('ready and blocked status lines stay compact', () => {
  assert.equal(
    reviewReadyStatus({ matched: 1, created: 5 }),
    'Ready: 1 matched · 5 new items will be added to catalog'
  );
  assert.equal(
    reviewBlockedStatus(['Add or select a supplier to confirm', '1 Check line']),
    'Add or select a supplier to confirm · 1 Check line'
  );
});

test('create-new resolutions keep remember and new-item fields', () => {
  const resolutions = invoiceMatchResolutions(
    [{ id: '0', draftLineIndex: 0 }],
    {
      '0': {
        createNew: true,
        remember: true,
        retailPrice: 5.99,
        packUnit: 'EA',
        shelfLifeDays: 8,
        department: 'DAIRY',
        unitCost: 24,
      },
    },
    true
  );
  assert.deepEqual(resolutions?.lines[0], {
    index: 0,
    remember: true,
    create_new: true,
    unit_cost: 24,
    retail_price: 5.99,
    pack_unit: 'EA',
    shelf_life_days: 8,
    department: 'DAIRY',
  });
});

test('review sheet wires inline new-item fields for every create-new line', () => {
  const sheet = readFileSync('components/features/receive/InvoicePageScanSheet.tsx', 'utf8');
  assert.match(sheet, /Item name/);
  assert.match(sheet, /Shelf price/);
  assert.match(sheet, /Pack size & unit/);
  assert.match(sheet, /\+ Add shelf life \(days\)/);
  assert.match(sheet, /Saves supplier alias/);
  assert.match(sheet, /watchCatalog=\{choice\?\.createNew === true \|\| line\.createNew === true\}/);
  assert.doesNotMatch(sheet, /newSupplier && choice\?\.createNew === true/);
  const match = readFileSync('components/features/receive/ReceiveLineProductMatch.tsx', 'utf8');
  assert.match(match, /Check match/);
  assert.match(match, /Use: /);
  assert.match(match, /Create new/);
  assert.match(match, /Match existing/);
  assert.match(match, /Use existing/);
});
