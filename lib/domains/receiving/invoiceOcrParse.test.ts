import assert from 'node:assert/strict';
import test from 'node:test';
import { draftLineReceivingFields } from '@/lib/domains/receiving/draftLineReceivingFields';
import { quantityKindForInvoiceUnit } from '@/lib/domains/receiving/invoiceUnitKind';
import { parseInvoiceIdentity, parseInvoiceLineFields, parseOcrInvoiceDate } from '@/lib/domains/receiving/invoiceOcrParse';
import { draftPostingBlockers, buildAuthoritativeOcrDraft, applyOcrDraftResolutions } from '@/lib/domains/receiving/invoiceOcrDraft';
import { isLedgerIdempotencyConflict } from '@/lib/domains/inventory/idempotencyConflict';

test('missing invoice identity stays blank', () => {
  const identity = parseInvoiceIdentity({});
  assert.equal(identity.vendorName, '');
  assert.equal(identity.invoiceNumber, '');
  assert.equal(identity.invoiceDate, '');
  assert.ok(identity.gaps.some((gap) => gap.includes('Invoice number')));
  assert.ok(identity.gaps.some((gap) => gap.includes('Vendor')));
});

test('an explicit grocery department is kept', () => {
  const line = parseInvoiceLineFields({ name: 'Paper Towels', quantity: 1, department: 'GROCERY' }, 1);
  assert.equal(line.department, 'GROCERY');
  assert.equal(line.departmentAssumed, false);
});

test('an explicit deli department is kept', () => {
  const line = parseInvoiceLineFields({ name: 'Rotisserie Chicken', quantity: 2, department: 'DELI_KITCHEN' }, 1);
  assert.equal(line.department, 'DELI_KITCHEN');
  assert.equal(line.departmentAssumed, false);
});

test('an unknown department stays on the produce fallback and is marked assumed', () => {
  const line = parseInvoiceLineFields({ name: 'Soap', quantity: 1, department: 'FROZEN' }, 1);
  assert.equal(line.department, 'PRODUCE');
  assert.equal(line.departmentAssumed, true);
  assert.match(line.gaps.join(' '), /FROZEN/);
  const grocery = parseInvoiceLineFields({ name: 'Soap', quantity: 1, department: 'grocery' }, 1);
  assert.equal(grocery.department, 'GROCERY');
  assert.equal(grocery.departmentAssumed, false);
  const draft = buildAuthoritativeOcrDraft({
    vendorName: 'North Market',
    invoiceNumber: 'INV-100',
    invoiceDate: '2026-11-08',
    totalAmount: 1,
    departmentBreakdown: { PRODUCE: 1 },
    lines: [
      {
        item_name: line.name,
        product_id: null,
        quantity: line.quantity,
        unit: 'cases',
        unit_cost: 1,
        department: line.department,
        case_pack_size: 1,
        line_confidence: 0.99,
        requires_approval: false,
        department_assumed: line.departmentAssumed,
      },
    ],
  });
  assert.ok(draft.lines[0]?.review_reasons?.includes('department_assumed'));
});

test('written invoice dates are kept and impossible dates stay blank', () => {
  assert.deepEqual(parseOcrInvoiceDate('November 8, 2026'), { invoiceDate: '2026-11-08', gap: null });
  assert.deepEqual(parseOcrInvoiceDate('8 Nov 2026'), { invoiceDate: '2026-11-08', gap: null });
  assert.deepEqual(parseOcrInvoiceDate('2026-11-08'), { invoiceDate: '2026-11-08', gap: null });
  const impossible = parseInvoiceIdentity({ invoiceDate: '2026-02-31' });
  assert.equal(impossible.invoiceDate, '');
  assert.match(impossible.gaps.join(' '), /not a real calendar date/);
  assert.doesNotMatch(impossible.gaps.join(' '), /ambiguous/);
});

test('both ambiguous readings in the past use the one closest to the receive date', () => {
  const parsed = parseOcrInvoiceDate('05-11-2026', { receivedOn: '2026-11-11' });
  assert.equal(parsed.invoiceDate, '2026-11-05');
  assert.match(parsed.gap ?? '', /ambiguous/);
  assert.match(parsed.gap ?? '', /2026-11-05 \(DD-MM\)/);
  assert.match(parsed.gap ?? '', /closer to the receive date 2026-11-11/);
  assert.match(parsed.gap ?? '', /Confirm this date/);

  const monthFirst = parseOcrInvoiceDate('11-05-2026', { receivedOn: '2026-12-01' });
  assert.equal(monthFirst.invoiceDate, '2026-11-05');
  assert.match(monthFirst.gap ?? '', /2026-11-05 \(MM-DD\)/);
  assert.match(monthFirst.gap ?? '', /closer to the receive date 2026-12-01/);
});

test('a future ambiguous reading is dropped', () => {
  const parsed = parseOcrInvoiceDate('05-11-2026', { receivedOn: '2026-05-20' });
  assert.equal(parsed.invoiceDate, '2026-05-11');
  assert.match(parsed.gap ?? '', /ambiguous/);
  assert.match(parsed.gap ?? '', /2026-05-11 \(MM-DD\)/);
  assert.match(parsed.gap ?? '', /2026-11-05 \(DD-MM\) is after the receive date 2026-05-20/);
  assert.match(parsed.gap ?? '', /Confirm this date/);
});

test('the other date field settles an ambiguous invoice date when it matches one reading', () => {
  const both = parseOcrInvoiceDate('05-11-2026', {
    receivedOn: '2026-11-11',
    orderDate: '05-11-26',
  });
  assert.equal(both.invoiceDate, '2026-11-05');
  assert.match(both.gap ?? '', /closer to the receive date/);
  assert.doesNotMatch(both.gap ?? '', /order date/);

  const settled = parseOcrInvoiceDate('05-11-2026', {
    receivedOn: '2026-11-11',
    orderDate: 'May 11, 2026',
  });
  assert.equal(settled.invoiceDate, '2026-05-11');
  assert.match(settled.gap ?? '', /ambiguous/);
  assert.match(settled.gap ?? '', /2026-05-11 \(MM-DD\)/);
  assert.match(settled.gap ?? '', /matches the order date/);
  assert.match(settled.gap ?? '', /Confirm this date/);
});

test('a date that is not ambiguous is stored without a review note', () => {
  assert.deepEqual(parseOcrInvoiceDate('15-11-2026', { receivedOn: '2026-11-01' }), {
    invoiceDate: '2026-11-15',
    gap: null,
  });
  assert.deepEqual(parseOcrInvoiceDate('2026-11-08', { receivedOn: '2026-01-01', orderDate: '05-11-26' }), {
    invoiceDate: '2026-11-08',
    gap: null,
  });
  const impossible = parseOcrInvoiceDate('02-31-2026');
  assert.equal(impossible.invoiceDate, '');
  assert.match(impossible.gap ?? '', /not a real calendar date/);
});

test('an unreadable quantity is not replaced with 1', () => {
  const line = parseInvoiceLineFields({ name: 'Lemons', quantity: 0, department: 'PRODUCE' }, 2);
  assert.equal(line.quantity, 0);
  assert.equal(line.quantityUnreadable, true);
  const missing = parseInvoiceLineFields({ quantity: 3 }, 1);
  assert.equal(missing.name, 'Unread line 1');
  assert.equal(missing.departmentAssumed, true);
});

test('case unit selects case quantity kind and an omitted unit stays units', () => {
  assert.equal(quantityKindForInvoiceUnit('cases'), 'cases');
  assert.equal(quantityKindForInvoiceUnit('CS'), 'cases');
  assert.equal(quantityKindForInvoiceUnit(undefined, 'units'), 'units');
  assert.equal(quantityKindForInvoiceUnit('lbs'), 'units');
});

test('container units are cases and weight or volume stays units', () => {
  for (const unit of [
    'BAG',
    'bg',
    'sack',
    'SK',
    'box',
    'bx',
    'crate',
    'carton',
    'pkg',
    'package',
    'tote',
    'bundle',
    'ctn',
    'flat',
    'tray',
    'pail',
  ]) {
    assert.equal(quantityKindForInvoiceUnit(unit), 'cases', unit);
  }
  assert.equal(quantityKindForInvoiceUnit('BAG', undefined, 1), 'cases');
  assert.equal(quantityKindForInvoiceUnit('BAG', undefined, 10), 'cases');
  assert.equal(quantityKindForInvoiceUnit('BAG', undefined, 1.5), 'units');
  assert.equal(quantityKindForInvoiceUnit('each', undefined, 10), 'units');
  assert.equal(quantityKindForInvoiceUnit('each'), 'units');
  assert.equal(quantityKindForInvoiceUnit('PC', undefined, 4.775), 'units');
  assert.equal(quantityKindForInvoiceUnit('EA', undefined, 12), 'units');
  assert.equal(quantityKindForInvoiceUnit('FLAT', undefined, 3), 'cases');
  assert.equal(quantityKindForInvoiceUnit('tray', undefined, 2), 'cases');
  assert.equal(quantityKindForInvoiceUnit('pail', undefined, 4), 'cases');
  assert.equal(quantityKindForInvoiceUnit('LB', undefined, 50), 'units');
  assert.equal(quantityKindForInvoiceUnit(undefined, undefined, 10), 'units');
  assert.equal(quantityKindForInvoiceUnit('BAG', 'units', 10), 'units');
  for (const unit of ['lb', 'lbs', 'kg', 'g', 'oz', 'l', 'ml']) {
    assert.equal(quantityKindForInvoiceUnit(unit, undefined, 50), 'units', unit);
  }
});

test('count lines post the printed quantity and a one-pack bag stays one', () => {
  const pc = draftLineReceivingFields({
    product_id: '',
    create_new: true,
    line_name: 'PC line',
    quantity: 4.775,
    unit: 'PC',
    unit_cost: 2,
    case_pack_size: 2,
  });
  assert.equal(quantityKindForInvoiceUnit('PC', undefined, pc.casesReceived), 'units');
  assert.equal(pc.packSize, 1);
  assert.equal(Number((pc.casesReceived * pc.packSize).toFixed(4)), 4.775);

  const each = draftLineReceivingFields({
    product_id: '',
    create_new: true,
    line_name: 'Each line',
    quantity: 12,
    unit: 'EA',
    unit_cost: 1,
    case_pack_size: 12,
  });
  assert.equal(quantityKindForInvoiceUnit('EA', undefined, each.casesReceived), 'units');
  assert.equal(each.packSize, 1);
  assert.equal(each.casesReceived * each.packSize, 12);

  const flat = draftLineReceivingFields({
    product_id: '',
    create_new: true,
    line_name: 'Flat line',
    quantity: 3,
    unit: 'FLAT',
    unit_cost: 8,
    case_pack_size: 8,
  });
  assert.equal(quantityKindForInvoiceUnit('FLAT', undefined, flat.casesReceived), 'cases');
  assert.equal(flat.packSize, 8);
  assert.equal(flat.casesReceived, 3);

  const oneBag = draftLineReceivingFields({
    product_id: '',
    create_new: true,
    line_name: 'Single bag',
    quantity: 1,
    unit: 'BAG',
    unit_cost: 14,
    case_pack_size: 1,
  });
  assert.equal(quantityKindForInvoiceUnit('BAG', undefined, oneBag.casesReceived), 'cases');
  assert.equal(oneBag.packSize, 1);
  assert.equal(oneBag.casesReceived * oneBag.packSize, 1);

  const pounds = draftLineReceivingFields({
    product_id: '',
    create_new: true,
    line_name: 'Onions',
    quantity: 50,
    unit: 'LB',
    unit_cost: 0.8,
    case_pack_size: 50,
  });
  assert.equal(quantityKindForInvoiceUnit('LB', undefined, pounds.casesReceived), 'units');
  assert.equal(pounds.packSize, 1);
  assert.equal(pounds.casesReceived, 50);
});

test('a blank vendor or invoice number cannot commit', () => {
  const blockers = draftPostingBlockers(
    {
      vendorName: ' ',
      invoiceNumber: 'INV-9',
      invoiceDate: '2026-11-08',
      lines: [
        {
          product_id: 'p',
          quantity: 1,
          unit_cost: 1,
          line_name: 'Apples',
          line_confidence: 0.99,
          requires_approval: false,
          review_reasons: [],
        },
      ],
    },
    { actorIsManager: true, manualReviewOverride: true }
  );
  assert.ok(blockers.some((line) => line.includes('Vendor')));
  const missingDate = draftPostingBlockers(
    {
      vendorName: 'North',
      invoiceNumber: 'INV-9',
      invoiceDate: ' ',
      lines: [
        {
          product_id: 'p',
          quantity: 1,
          unit_cost: 1,
          line_name: 'Apples',
          line_confidence: 0.99,
          requires_approval: false,
          review_reasons: [],
        },
      ],
    },
    { actorIsManager: true, manualReviewOverride: true }
  );
  assert.deepEqual(missingDate, ['Invoice date was not read.']);
});

test('mixed draft keeps the unreadable line and blocks the whole commit', () => {
  const draft = buildAuthoritativeOcrDraft({
    vendorName: 'North Market',
    invoiceNumber: 'INV-100',
    invoiceDate: '2026-11-08',
    totalAmount: 10,
    departmentBreakdown: { PRODUCE: 10 },
    lines: [
      {
        item_name: 'Apples',
        product_id: 'apple',
        quantity: 2,
        unit: 'cases',
        unit_cost: 5,
        department: 'PRODUCE',
        case_pack_size: 10,
        line_confidence: 0.99,
        requires_approval: false,
      },
      {
        item_name: 'Unread line 2',
        product_id: null,
        quantity: 0,
        unit: 'cases',
        unit_cost: 4,
        department: 'PRODUCE',
        case_pack_size: 1,
        line_confidence: 0.99,
        requires_approval: false,
        quantity_unreadable: true,
        department_assumed: true,
      },
    ],
  });
  assert.equal(draft.lines.length, 2);
  assert.ok(draft.lines[1]?.review_reasons?.includes('quantity_unreadable'));
  assert.ok(draft.lines[1]?.review_reasons?.includes('name_unreadable'));
  assert.ok(draft.lines[1]?.review_reasons?.includes('department_assumed'));
  const blocked = draftPostingBlockers(draft, { actorIsManager: true, manualReviewOverride: true });
  assert.ok(blocked.length > 0);
  const staff = applyOcrDraftResolutions(
    draft,
    { lines: [{ index: 1, line_name: 'Lemons', quantity: 3, department: 'PRODUCE' }] },
    { actorIsManager: false, manualReviewOverride: true }
  );
  assert.equal(staff.lines[1]?.line_name, 'Lemons');
  assert.equal(staff.lines[1]?.quantity, 3);
  assert.equal(staff.lines[1]?.department_assumed, true);
  assert.equal(staff.totalAmount, Number((2 * 5 + 3 * 4).toFixed(2)));
  const resolved = applyOcrDraftResolutions(
    staff,
    { lines: [{ index: 1, department: 'PRODUCE' }] },
    { actorIsManager: true, manualReviewOverride: true }
  );
  assert.equal(resolved.lines[1]?.department_assumed, false);
  assert.equal(
    draftPostingBlockers(resolved, { actorIsManager: true, manualReviewOverride: true }).some((row) =>
      /not matched/.test(row)
    ),
    true
  );
  resolved.lines[1]!.product_id = 'lemons';
  const still = draftPostingBlockers(resolved, { actorIsManager: false, manualReviewOverride: false });
  assert.equal(still.length, 0);
  const assumedOnly = buildAuthoritativeOcrDraft({
    vendorName: 'North Market',
    invoiceNumber: 'INV-100',
    invoiceDate: '2026-11-08',
    totalAmount: 4,
    departmentBreakdown: { PRODUCE: 4 },
    lines: [
      {
        item_name: 'Cream',
        product_id: 'cream',
        quantity: 1,
        unit: 'cases',
        unit_cost: 4,
        department: 'PRODUCE',
        case_pack_size: 1,
        line_confidence: 0.99,
        requires_approval: false,
        department_assumed: true,
      },
    ],
  });
  assert.ok(assumedOnly.lines[0]?.review_reasons?.includes('department_assumed'));
  assert.ok(
    draftPostingBlockers(assumedOnly, { actorIsManager: false, manualReviewOverride: true }).length > 0
  );
  assert.match(
    draftPostingBlockers(assumedOnly, { actorIsManager: true, manualReviewOverride: true }).join(' '),
    /department_assumed/
  );
});

test('only the ledger idempotency key is treated as a replay', () => {
  assert.equal(isLedgerIdempotencyConflict({ code: 'P2002', meta: { target: ['key'] } }), true);
  assert.equal(
    isLedgerIdempotencyConflict({ code: 'P2002', meta: { target: ['barcode'] } }),
    false
  );
  assert.equal(isLedgerIdempotencyConflict({ code: 'P2003' }), false);
});
