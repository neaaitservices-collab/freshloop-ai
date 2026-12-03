import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { planOcrCommitEffects } from '@/lib/domains/receiving/invoiceOcrCommit';

const avocado = {
  product_id: '',
  create_new: true,
  unit_cost: 4.5,
  line_name: 'Avocados',
};

test('without confirmCommit there is no ledger write and no new SKU', () => {
  const preview = planOcrCommitEffects({ confirmCommit: false, lines: [avocado] });
  assert.deepEqual(preview, { writesLedger: false, createsSku: false, blocked: null });
});

test('an unresolved catalog line blocks confirm and creates nothing', () => {
  const blocked = planOcrCommitEffects({
    confirmCommit: true,
    lines: [{ product_id: '', unit_cost: 4.5, line_name: 'Avocados' }],
  });
  assert.equal(blocked.writesLedger, false);
  assert.equal(blocked.createsSku, false);
  assert.match(blocked.blocked ?? '', /catalog/);
});

test('explicit create-new is the only path that plans a new SKU', () => {
  const allowed = planOcrCommitEffects({ confirmCommit: true, lines: [avocado] });
  assert.equal(allowed.blocked, null);
  assert.equal(allowed.createsSku, true);
  assert.equal(allowed.writesLedger, true);

  const matched = planOcrCommitEffects({
    confirmCommit: true,
    lines: [{ product_id: 'sku-avocados', unit_cost: 4.5, line_name: 'Avocados' }],
  });
  assert.equal(matched.createsSku, false);
  assert.equal(matched.writesLedger, true);
});

test('the scan sheet refuses confirm while a line is unmatched', () => {
  const sheet = readFileSync('components/features/receive/InvoicePageScanSheet.tsx', 'utf8');
  const confirm = sheet.slice(sheet.indexOf('const confirm = async'), sheet.indexOf('const addPrintedSupplier'));
  const guard = confirm.indexOf('lineUnresolvedForReceive');
  const post = confirm.indexOf('confirmCommit: true');
  assert.ok(guard >= 0);
  assert.ok(post > guard);
});

test('the invoice route posts stock only after confirmCommit', () => {
  const route = readFileSync('app/api/invoice-ocr/route.ts', 'utf8');
  const commitAt = route.indexOf('await commitInvoiceOcrReceipts');
  const gateAt = route.lastIndexOf('confirmCommit === true', commitAt);
  assert.ok(commitAt > gateAt && gateAt >= 0);
  assert.equal(route.slice(0, gateAt).includes('await commitInvoiceOcrReceipts'), false);
  assert.equal(route.includes('product.create'), false);
});
