import assert from 'node:assert/strict';
import test from 'node:test';
import {
  completeInvoiceCommit,
  partitionSupplierMatchCommitLines,
  resolveInvoiceReceipt,
  settleCommitPosts,
  vendorInvoiceDuplicateKey,
} from '@/lib/domains/receiving/invoiceOcrCommit';
import {
  applySupplierMatchCreatesIfAbsent,
  planSupplierMatchWrites,
} from '@/lib/domains/receiving/supplierProductMatch';
import { invoiceLinePostInput } from '@/lib/domains/receiving/supplierInvoiceIdentity';
import { roundCad } from '@/lib/utils/money';
import { rememberLedgerRead } from '@/lib/domains/inventory/ledgerCache';
import type { ReceivingLogPostInput, ReceivingLogPostResult } from '@/lib/domains/receiving/receivingLogPost';
import { draftIsFullyPosted } from '@/lib/domains/receiving/invoiceOcrReceive';

function commitPost(overrides: Partial<ReceivingLogPostInput>): ReceivingLogPostInput {
  return {
    itemName: 'Apples',
    casesReceived: 2,
    caseCost: 4,
    packSize: 1,
    splitFactor: 1,
    retailUnit: 'units',
    marginMode: '40',
    currentRetailPrice: 1,
    externalLogId: '33333333-3333-4333-8333-333333333333',
    ...overrides,
  };
}

test('case receipts use catalog sellable units per case, not raw invoice pack', () => {
  const resolved = resolveInvoiceReceipt(
    {
      product_id: 'sku',
      quantity: 2,
      quantity_kind: 'cases',
      unit_cost: 24,
      case_pack_size: 12,
    },
    6
  );
  assert.equal(resolved.units, 12);
  assert.equal(resolved.unitCost, 4);
});

test('a case post keeps a printed pack and a unit post does not multiply it', async () => {
  const bag = await invoiceLinePostInput(
    {
      printedName: '10LB CANDY CANE BEETS',
      quantity: 1,
      unitCost: 14,
      quantityKind: 'cases',
      casePackSize: 10,
    },
    '33333333-3333-4333-8333-333333333333',
    'supplier-beets'
  );
  assert.equal(bag.packSize, 10);
  assert.equal(bag.casesReceived, 1);
  assert.equal(roundCad(bag.caseCost / bag.packSize), roundCad(1.4));

  const pounds = await invoiceLinePostInput(
    {
      printedName: 'SPANISH ONIONS',
      quantity: 50,
      unitCost: 0.8,
      quantityKind: 'units',
      casePackSize: 50,
    },
    '33333333-3333-4333-8333-333333333334',
    'supplier-onions'
  );
  assert.equal(pounds.packSize, 1);
  assert.equal(pounds.casesReceived, 50);
});

test('unit receipts keep the quoted unit cost', () => {
  const resolved = resolveInvoiceReceipt(
    { product_id: 'sku', quantity: 3, unit_cost: 1.25 },
    12
  );
  assert.equal(resolved.units, 3);
  assert.equal(resolved.unitCost, 1.25);
});

test('a $0 line is left out of stock and the paid lines still post', async () => {
  const posted: string[] = [];
  const settled = await settleCommitPosts(
    [commitPost({ itemName: 'Paid apples', caseCost: 4 }), commitPost({ itemName: 'Free greens', caseCost: 0, casesReceived: 1 })],
    async (post) => {
      posted.push(post.itemName);
      const row: ReceivingLogPostResult = {
        itemName: post.itemName,
        stock: {
          posted: true,
          transactionId: 'tx-paid',
          productId: 'paid',
          unitsAdded: post.casesReceived,
          onHand: post.casesReceived,
          productName: post.itemName,
        },
      };
      return row;
    }
  );
  assert.deepEqual(posted, ['Paid apples']);
  assert.equal(settled.postedRows.length, 1);
  assert.equal(settled.receipts[0]?.unitsAdded, 2);
  assert.equal(settled.receipts[1]?.unitsAdded, 0);
  assert.equal(settled.receipts[1]?.transactionId, '');
  assert.equal(
    draftIsFullyPosted({
      lines: [{}, {}],
      postedLineIndexes: [0],
      skippedReviewIndexes: [1],
    }),
    true
  );
});

test('duplicate guard loads the raw page key and the merged base without rewriting other numbers', () => {
  const invoiceDate = new Date('2026-10-11T00:00:00.000Z');
  const legacy = vendorInvoiceDuplicateKey({
    supplierId: 'sup-tony',
    invoiceNumber: '900375 01',
    invoiceDate,
  });
  const merged = vendorInvoiceDuplicateKey({
    supplierId: 'sup-tony',
    invoiceNumber: '900375',
    invoiceDate,
  });
  assert.equal(legacy.supplierId, merged.supplierId);
  assert.equal(legacy.invoiceDate.getTime(), merged.invoiceDate.getTime());
  assert.ok(legacy.invoiceNumbers.includes('900375 01'));
  assert.ok(legacy.invoiceNumbers.includes('900375'));
  assert.ok(merged.invoiceNumbers.includes('900375'));
  assert.ok(merged.invoiceNumbers.includes('900375 01'));
  assert.equal(legacy.storedInvoiceNumber, '900375 01');
  assert.equal(merged.storedInvoiceNumber, '900375');

  const singlePage = vendorInvoiceDuplicateKey({
    supplierId: 'sup-tony',
    invoiceNumber: '2024 01',
    invoiceDate,
  });
  assert.deepEqual(singlePage.invoiceNumbers, ['2024 01']);
  assert.equal(singlePage.storedInvoiceNumber, '2024 01');

  const hyphen = vendorInvoiceDuplicateKey({
    supplierId: 'sup-tony',
    invoiceNumber: '1001-01',
    invoiceDate,
  });
  assert.deepEqual(hyphen.invoiceNumbers, ['1001-01']);
  assert.equal(hyphen.storedInvoiceNumber, '1001-01');
});

test('a post-commit failure is warned and the cache still refreshes', async () => {
  const bucket = new Map();
  let loads = 0;
  await rememberLedgerRead(bucket, 'commit-cache', 60_000, async () => {
    loads += 1;
    return 1;
  });
  const warnings: string[] = [];
  const original = console.warn;
  console.warn = (...args: unknown[]) => {
    warnings.push(args.map((part) => String(part)).join(' '));
  };
  try {
    await completeInvoiceCommit(() => {
      throw new Error('cache bus down');
    });
  } finally {
    console.warn = original;
  }
  await rememberLedgerRead(bucket, 'commit-cache', 60_000, async () => {
    loads += 1;
    return 2;
  });
  assert.match(warnings.join('\n'), /cache bus down/);
  assert.equal(loads, 2);
});

test('a zero quantity does not invent units', () => {
  const resolved = resolveInvoiceReceipt(
    { product_id: 'sku', quantity: 0, quantity_kind: 'cases', unit_cost: 10 },
    8
  );
  assert.deepEqual(resolved, { units: 0, unitCost: 0 });
});

test('invoice commit partitions explicit remaps from implicit auto-learn', () => {
  const lines = [
    { product_id: 'a', remember: true, supplier_code: 'C1' },
    { product_id: 'b', product_picked: true, printed_name: 'Picked line' },
    { product_id: 'c', printed_name: 'Implicit line', line_name: 'Implicit line' },
    { product_id: 'd', unlink_match: true, match_source: 'name' as const, printed_name: 'Drop me' },
  ];
  const { explicit, implicitAutoLearn } = partitionSupplierMatchCommitLines(lines);
  assert.equal(explicit.length, 3);
  assert.equal(implicitAutoLearn.length, 1);
  assert.equal(implicitAutoLearn[0]?.product_id, 'c');
});

test('implicit auto-learn creates links only when absent', async () => {
  const implicit = [
    {
      product_id: 'tomatoes',
      supplier_code: 'ZZ-1',
      printed_name: 'Hot House Tomatoes, ON',
      line_name: 'Hot House Tomatoes, ON',
    },
  ];
  const writes = planSupplierMatchWrites(implicit, 'deodato', { autoLearn: true });
  assert.equal(writes.length, 2);
  const existing = { productId: 'other-sku' };
  let createCalls = 0;
  let updateCalls = 0;
  const db = {
    $transaction: async () => undefined,
    supplierProductMatch: {
      findUnique: async () => existing,
      create: async () => {
        createCalls += 1;
        return { id: 'new' };
      },
      update: async () => {
        updateCalls += 1;
        return { id: 'updated' };
      },
    },
  };
  await applySupplierMatchCreatesIfAbsent(db as never, 'deodato', 'clerk_1', writes);
  assert.equal(createCalls, 0);
  assert.equal(updateCalls, 0);
});
