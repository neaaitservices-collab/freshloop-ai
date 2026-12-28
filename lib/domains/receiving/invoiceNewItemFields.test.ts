import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { invoiceOcrResolutionsSchema } from '@/lib/security/schemas/invoiceOcr';
import {
  clerkDepartmentForCreateNew,
  newItemMarginHint,
  newItemMissingFields,
  packMeasureUnitFromChoice,
  packUnitChoiceFromMeasure,
  reviewBlockedStatus,
  reviewReadyStatus,
} from '@/lib/domains/receiving/invoiceNewItemFields';
import { invoiceMatchResolutions } from '@/lib/domains/receiving/invoiceMatchChoice';
import {
  applyOcrDraftResolutions,
  buildAuthoritativeOcrDraft,
} from '@/lib/domains/receiving/invoiceOcrDraft';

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

test('Save for later omits an assumed department and keeps department_assumed', () => {
  const seededDepartment = clerkDepartmentForCreateNew('DAIRY', true);
  assert.equal(seededDepartment, undefined);
  const resolutions = invoiceMatchResolutions(
    [{ id: '0', draftLineIndex: 0 }],
    {
      '0': {
        createNew: true,
        remember: true,
        department: seededDepartment,
        unitCost: 24,
      },
    },
    true
  );
  assert.equal(resolutions?.lines[0]?.create_new, true);
  assert.equal(resolutions?.lines[0]?.department, undefined);

  const draft = buildAuthoritativeOcrDraft({
    vendorName: 'GSSBABABA',
    invoiceNumber: '906149',
    invoiceDate: '2026-12-28',
    totalAmount: 96,
    departmentBreakdown: { DAIRY: 96 },
    lines: [
      {
        item_name: '2% Milk 4L',
        product_id: null,
        quantity: 4,
        unit: 'cases',
        unit_cost: 24,
        department: 'DAIRY',
        department_assumed: true,
        case_pack_size: 4,
        line_confidence: 0.99,
        requires_approval: false,
      },
    ],
  });
  const saved = applyOcrDraftResolutions(
    draft,
    { lines: resolutions?.lines ?? [] },
    { actorIsManager: false, manualReviewOverride: false }
  );
  assert.equal(saved.lines[0]?.create_new, true);
  assert.equal(saved.lines[0]?.department, 'DAIRY');
  assert.equal(saved.lines[0]?.department_assumed, true);

  const picked = clerkDepartmentForCreateNew('DAIRY', false);
  assert.equal(picked, 'DAIRY');
  const sheet = readFileSync('components/features/receive/InvoicePageScanSheet.tsx', 'utf8');
  assert.match(sheet, /department: clerkDepartmentForCreateNew\(line\.department, line\.departmentAssumed\)/);
  assert.match(sheet, /department: clerkDepartmentForCreateNew\(next\.department, next\.departmentAssumed\)/);
});

test('Needs attention still counts dock Credit and Pick department lines', () => {
  const sheet = readFileSync('components/features/receive/InvoicePageScanSheet.tsx', 'utf8');
  const start = sheet.indexOf('const lineAttentionFacts');
  const end = sheet.indexOf('const attentionCount', start);
  assert.ok(start >= 0 && end > start);
  const block = sheet.slice(start, end);
  assert.match(block, /pill === 'Pick department'/);
  assert.match(block, /dockCredit: effectiveDockCredit\(line, dockCredit, index\)/);
  assert.doesNotMatch(block, /dockCredit: false/);
});

test('Match existing stops re-saving create_new on a previously new line', () => {
  const sheet = readFileSync('components/features/receive/InvoicePageScanSheet.tsx', 'utf8');
  const start = sheet.indexOf('function newSupplierLineResolutions');
  const end = sheet.indexOf('function effectiveDockCredit', start);
  assert.ok(start >= 0 && end > start);
  const block = sheet.slice(start, end);
  assert.match(block, /choice\?\.createNew === false \|\| choice\?\.productPicked === true/);
  assert.match(
    sheet,
    /choice\?\.createNew !== false &&\s*choice\?\.productPicked !== true &&\s*\(choice\?\.createNew === true \|\| line\.createNew === true\)/
  );
});

test('assumed departments stay unconfirmed until the clerk picks one', () => {
  const sheet = readFileSync('components/features/receive/InvoicePageScanSheet.tsx', 'utf8');
  const commit = readFileSync('lib/domains/receiving/invoiceOcrCommit.ts', 'utf8');
  const receive = readFileSync('lib/domains/receiving/invoiceOcrReceive.ts', 'utf8');
  assert.match(sheet, /value=\{line\.departmentAssumed \? '' : \(line\.department \?\? ''\)\}/);
  const addStart = sheet.indexOf('const addPrintedSupplier');
  const addEnd = sheet.indexOf('const movePage', addStart);
  assert.ok(addStart >= 0 && addEnd > addStart);
  assert.doesNotMatch(sheet.slice(addStart, addEnd), /department: line\.department/);
  assert.match(commit, /if \(line\.department_assumed === true \|\| !line\.department\) \{\s*return null;/);
  assert.match(commit, /departmentAssumed: item\.department_assumed === true/);
  assert.doesNotMatch(commit, /departmentAssumed: creating === true \? false/);
  assert.match(receive, /line\.department_assumed\s*\?\s*\{ departmentAssumed: true \}/);
  assert.doesNotMatch(receive, /line\.create_new === true && line\.department/);
});

test('resume does not let catalog checks overwrite a saved create-new line', () => {
  const sheet = readFileSync('components/features/receive/InvoicePageScanSheet.tsx', 'utf8');
  const start = sheet.indexOf('const noteMatchCheck');
  const end = sheet.indexOf('useEffect(() => {\n    if (!open || step !== \'scanning\'', start);
  assert.ok(start >= 0 && end > start);
  const block = sheet.slice(start, end);
  const guardAt = block.indexOf('if (currentView.lines[index]?.createNew === true) return;');
  const optedOutAt = block.indexOf('lineEdits[index]?.createNew === false');
  const presetAt = block.indexOf('applyNewSupplierPreset');
  assert.ok(guardAt >= 0 && optedOutAt > guardAt && presetAt > optedOutAt);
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
