import assert from 'node:assert/strict';
import test from 'node:test';
import { selectInvoiceHeaderTotal } from '@/lib/domains/receiving/invoiceHeaderTotal';
import {
  applyOcrDraftResolutions,
  buildAuthoritativeOcrDraft,
  draftPostingBlockers,
  isZeroDollarDraftLine,
  type AuditedDraftSourceLine,
} from '@/lib/domains/receiving/invoiceOcrDraft';
import { ZERO_DOLLAR_REVIEW_REASON } from '@/lib/domains/receiving/receivingLogPost';

function source(overrides: Partial<AuditedDraftSourceLine> = {}): AuditedDraftSourceLine {
  return {
    item_name: 'Apples',
    product_id: 'apples',
    quantity: 2,
    unit: 'cases',
    unit_cost: 10,
    department: 'PRODUCE',
    case_pack_size: 1,
    line_confidence: 0.99,
    requires_approval: false,
    ...overrides,
  };
}

function draftFrom(lines: AuditedDraftSourceLine[], printedSubtotal?: number) {
  return buildAuthoritativeOcrDraft({
    vendorName: 'Tony Deodato',
    invoiceNumber: '896347',
    invoiceDate: '2026-10-15',
    totalAmount: 852.1,
    ...(printedSubtotal !== undefined ? { printedSubtotal } : {}),
    departmentBreakdown: { PRODUCE: 0 },
    lines,
  });
}

test('an unmatched line blocks confirm, and a low extraction confidence still does', () => {
  const draft = draftFrom([
    source({ item_name: 'Unknown greens', product_id: null, line_confidence: 0.96 }),
    source({ item_name: 'Apples', product_id: 'apples', line_confidence: 0.4, requires_approval: true }),
  ]);
  const blockers = draftPostingBlockers(draft, { actorIsManager: false, manualReviewOverride: false });
  assert.match(blockers.join(' '), /Unknown greens is not matched/);
  assert.match(blockers.join(' '), /Line 2 is unresolved/);
  const overridden = draftPostingBlockers(draft, { actorIsManager: true, manualReviewOverride: true });
  assert.match(overridden.join(' '), /Line 2 is unresolved \(low_confidence\)/);
  assert.equal(overridden.some((line) => /cost_guardrail/.test(line)), false);
  const unreadable = draftFrom([
    source({ item_name: 'Unread line 1', product_id: null, quantity: 0, line_confidence: 0.2 }),
  ]);
  assert.match(
    draftPostingBlockers(unreadable, { actorIsManager: true, manualReviewOverride: true }).join(' '),
    /Line 1 is unresolved/
  );
});

test('manager approval clears cost_guardrail, including a stale scan list, and a clerk override does not', () => {
  const draft = draftFrom([
    source({ item_name: 'Bananas', requires_approval: true, line_confidence: 0.99 }),
    source({ item_name: 'Unread line 2', product_id: null, quantity: 0, line_confidence: 0.99 }),
  ]);
  assert.match(
    draftPostingBlockers(draft, { actorIsManager: true, manualReviewOverride: false }).join(' '),
    /Line 1 is unresolved \(cost_guardrail\)/
  );
  const manager = draftPostingBlockers(draft, { actorIsManager: true, manualReviewOverride: true });
  assert.equal(manager.some((row) => /cost_guardrail/.test(row)), false);
  assert.match(manager.join(' '), /Line 2 is unresolved/);
  assert.match(
    draftPostingBlockers(draft, { actorIsManager: false, manualReviewOverride: true }).join(' '),
    /cost_guardrail/
  );

  const stale = {
    ...draftFrom([source({ line_confidence: 0.99, requires_approval: false })]),
    pageScanBlockers: [
      'Line 8 is unresolved (cost_guardrail).',
      'Line 17 is unresolved (cost_guardrail, low_confidence).',
      'Line 38 is unresolved (quantity_unreadable).',
    ],
  };
  const cleared = draftPostingBlockers(stale, { actorIsManager: true, manualReviewOverride: true });
  assert.equal(cleared.includes('Line 8 is unresolved (cost_guardrail).'), false);
  assert.equal(cleared.includes('Line 17 is unresolved (low_confidence).'), true);
  assert.equal(cleared.includes('Line 38 is unresolved (quantity_unreadable).'), true);
  const clerk = draftPostingBlockers(stale, { actorIsManager: false, manualReviewOverride: true });
  assert.equal(clerk.includes('Line 8 is unresolved (cost_guardrail).'), true);
  const unchecked = draftPostingBlockers(stale, { actorIsManager: true, manualReviewOverride: false });
  assert.equal(unchecked.includes('Line 8 is unresolved (cost_guardrail).'), true);
});

test('a subtotal mismatch and a line total gap do not require a price override', () => {
  const draft = draftFrom([
    source({ line_total_mismatch: true, line_confidence: 0.99, requires_approval: false }),
  ]);
  draft.pageScanReviewFlags = ['Invoice subtotal 1945.55 does not match the line sum 1232.55.'];
  const blockers = draftPostingBlockers(draft, { actorIsManager: true, manualReviewOverride: false });
  assert.equal(blockers.some((row) => /subtotal|line_total_mismatch|cost_guardrail/.test(row)), false);
  assert.equal(
    draft.lines[0]?.review_reasons?.includes('line_total_mismatch'),
    true
  );
});

test('header total uses the printed subtotal, otherwise the line sum', () => {
  assert.equal(selectInvoiceHeaderTotal({ printedSubtotal: 1536.08, lineAmounts: [1500.75] }), 1536.08);
  assert.equal(selectInvoiceHeaderTotal({ printedSubtotal: 0, lineAmounts: [10, 5.5] }), 15.5);
  assert.equal(selectInvoiceHeaderTotal({ printedSubtotal: null, lineAmounts: [852.1, 648.65] }), 1500.75);

  const printed = draftFrom(
    [source({ quantity: 1, unit_cost: 1500.75 })],
    1536.08
  );
  assert.equal(printed.totalAmount, 1536.08);
  printed.printedHst = 35.33;
  const kept = applyOcrDraftResolutions(printed, { lines: [{ index: 0, quantity: 4 }] });
  assert.equal(kept.totalAmount, 1536.08);

  const summed = draftFrom([
    source({ quantity: 1, unit_cost: 800.5 }),
    source({ item_name: 'Pears', product_id: 'pears', quantity: 1, unit_cost: 700.25 }),
  ]);
  assert.equal(summed.totalAmount, 1500.75);
});

test('a bag with a printed pack is reviewed as cases and a pound line stays units', () => {
  const beets = draftFrom([
    source({
      item_name: '10LB CANDY CANE BEETS',
      product_id: '',
      quantity: 1,
      unit: 'BAG',
      unit_cost: 14,
      case_pack_size: 10,
    }),
  ]);
  const beet = beets.lines[0];
  assert.ok(beet);
  assert.equal(beet.quantity_kind, 'cases');
  assert.equal(beet.case_pack_size, 10);
  const shown = beet.unit || (beet.quantity_kind === 'cases' ? 'cases' : 'units');
  assert.equal(shown, 'cases');

  const onions = draftFrom([
    source({
      item_name: 'SPANISH ONIONS',
      product_id: '',
      quantity: 1,
      unit: 'lb',
      unit_cost: 20,
      case_pack_size: 50,
    }),
  ]);
  const onion = onions.lines[0];
  assert.ok(onion);
  assert.equal(onion.quantity_kind, 'units');
  assert.equal(onion.unit, undefined);
});

test('pack and cost edits apply only to a new item, and a zero cost is rejected', () => {
  const matched = draftFrom([source({ product_id: 'apples', unit_cost: 10, case_pack_size: 1 })]);
  const ignored = applyOcrDraftResolutions(matched, {
    lines: [{ index: 0, product_id: 'apples', unit_cost: 4, case_pack_size: 8 }],
  });
  assert.equal(ignored.lines[0]?.unit_cost, 10);
  assert.equal(ignored.lines[0]?.case_pack_size, 1);

  const fresh = draftFrom([source({ product_id: '', unit_cost: 10, case_pack_size: 1 })]);
  const edited = applyOcrDraftResolutions(fresh, {
    lines: [{ index: 0, create_new: true, unit_cost: 6, case_pack_size: 4 }],
  });
  assert.equal(edited.lines[0]?.unit_cost, 6);
  assert.equal(edited.lines[0]?.case_pack_size, 4);
  assert.equal(edited.lines[0]?.create_new, true);

  assert.throws(
    () =>
      applyOcrDraftResolutions(fresh, {
        lines: [{ index: 0, create_new: true, unit_cost: 0 }],
      }),
    /greater than zero/
  );
  assert.equal(fresh.lines[0]?.unit_cost, 10);
});

test('create-new keeps an assumed department until the clerk picks one', () => {
  const draft = draftFrom([
    source({
      product_id: '',
      item_name: 'Mystery Widget',
      department: 'PRODUCE',
      department_assumed: true,
      unit_cost: 2,
    }),
  ]);
  const kept = applyOcrDraftResolutions(
    draft,
    { lines: [{ index: 0, create_new: true, remember: true }] },
    { actorIsManager: false, manualReviewOverride: false }
  );
  assert.equal(kept.lines[0]?.create_new, true);
  assert.equal(kept.lines[0]?.department, 'PRODUCE');
  assert.equal(kept.lines[0]?.department_assumed, true);
});

test('a clerk can set department on a create-new line', () => {
  const draft = draftFrom([
    source({
      product_id: '',
      item_name: '2% Milk 4L',
      department: 'PRODUCE',
      department_assumed: true,
      unit_cost: 24,
    }),
  ]);
  const staff = applyOcrDraftResolutions(
    draft,
    {
      lines: [
        {
          index: 0,
          create_new: true,
          department: 'DAIRY',
          retail_price: 5.99,
          pack_unit: 'EA',
          shelf_life_days: 8,
          remember: true,
        },
      ],
    },
    { actorIsManager: false, manualReviewOverride: false }
  );
  assert.equal(staff.lines[0]?.create_new, true);
  assert.equal(staff.lines[0]?.department, 'DAIRY');
  assert.equal(staff.lines[0]?.department_assumed, false);
  assert.equal(staff.lines[0]?.retail_price, 5.99);
  assert.equal(staff.lines[0]?.pack_unit, 'EA');
  assert.equal(staff.lines[0]?.shelf_life_days, 8);
  assert.equal(staff.lines[0]?.remember, true);
});

test('a clerk cannot clear an assumed department', () => {
  const draft = draftFrom([
    source({ product_id: 'cream', item_name: 'Cream', department: 'PRODUCE', department_assumed: true }),
  ]);
  const staff = applyOcrDraftResolutions(
    draft,
    { lines: [{ index: 0, department: 'DAIRY' }] },
    { actorIsManager: false, manualReviewOverride: true }
  );
  assert.equal(staff.lines[0]?.department_assumed, true);
  assert.equal(staff.lines[0]?.department, 'PRODUCE');
});

test('a $0 line stays on the draft for review and does not block the other lines', () => {
  assert.equal(isZeroDollarDraftLine({ unit_cost: 0 }), true);
  assert.equal(isZeroDollarDraftLine({ unit_cost: 0, cost_unreadable: true }), false);
  assert.equal(isZeroDollarDraftLine({ unit_cost: -4, quantity: 2 }), true);
  assert.equal(isZeroDollarDraftLine({ quantity: -1, unit_cost: 6 }), true);
  assert.equal(
    isZeroDollarDraftLine({
      unit_cost: 0,
      quantity: 2,
      line_total_mismatch: true,
      line_total_note: 'Line 5 unit cost 0.00 × 2 = 0.00; printed total 148.20 (gap 148.20).',
    }),
    false
  );
  const draft = draftFrom([
    source(),
    source({
      item_name: 'Shipped zero greens',
      product_id: null,
      quantity: 0,
      unit_cost: 0,
      line_confidence: 0.2,
    }),
  ]);
  assert.equal(draft.lines.length, 2);
  assert.equal(draft.lines[1]?.line_total_note, ZERO_DOLLAR_REVIEW_REASON);
  assert.deepEqual(draft.lines[1]?.review_reasons, []);
  const blockers = draftPostingBlockers(draft, { actorIsManager: false, manualReviewOverride: false });
  assert.equal(blockers.length, 0);
});

test('a credit skips catalog, a $0 misread blocks, and a manager can mark it not stocked', () => {
  const credit = draftFrom([
    source(),
    source({
      item_name: 'Credit bananas',
      product_id: null,
      quantity: 1,
      unit_cost: -3,
    }),
  ]);
  assert.equal(
    draftPostingBlockers(credit, { actorIsManager: false, manualReviewOverride: false }).length,
    0
  );
  assert.equal(credit.totalAmount, 17);
  const kept = applyOcrDraftResolutions(credit, {
    lines: [{ index: 1, create_new: true, unit_cost: 0 }],
  });
  assert.equal(kept.lines[1]?.create_new, false);
  assert.equal(kept.lines[1]?.unit_cost, -3);

  const misread = draftFrom([
    source({ product_id: 'chips', item_name: 'Corn chips', quantity: 2, unit_cost: 0 }),
  ]);
  const line = misread.lines[0];
  assert.ok(line);
  line.line_total_mismatch = true;
  line.printed_line_total = 148.2;
  line.line_total_note = 'Line 5 unit cost 0.00 × 2 = 0.00; printed total 148.20 (gap 148.20).';
  const blocked = draftPostingBlockers(misread, { actorIsManager: false, manualReviewOverride: false });
  assert.match(blocked.join(' '), /148\.20/);
  const clerk = applyOcrDraftResolutions(
    misread,
    { lines: [{ index: 0, not_stocked: true, not_stocked_reason: 'OCR read the price as zero' }] },
    { actorIsManager: false, manualReviewOverride: false }
  );
  assert.match(
    draftPostingBlockers(clerk, { actorIsManager: false, manualReviewOverride: false }).join(' '),
    /manager/
  );
  const manager = applyOcrDraftResolutions(
    misread,
    { lines: [{ index: 0, not_stocked: true, not_stocked_reason: '  OCR read the price as zero  ' }] },
    { actorIsManager: true, manualReviewOverride: true }
  );
  assert.equal(manager.lines[0]?.not_stocked_reason, 'OCR read the price as zero');
  assert.equal(
    draftPostingBlockers(manager, { actorIsManager: true, manualReviewOverride: true }).length,
    0
  );
  const priced = applyOcrDraftResolutions(misread, {
    lines: [{ index: 0, unit_cost: 74.1 }],
  });
  assert.equal(priced.lines[0]?.unit_cost, 74.1);
  assert.equal(
    draftPostingBlockers(priced, { actorIsManager: false, manualReviewOverride: false }).some((row) =>
      /unit price/i.test(row)
    ),
    false
  );
});
