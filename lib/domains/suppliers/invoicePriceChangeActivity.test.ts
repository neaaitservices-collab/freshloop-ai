import assert from 'node:assert/strict';
import test from 'node:test';
import type { ReceivingLogPostInput } from '@/lib/domains/receiving/receivingLogPost';
import type { LotTx } from '@/lib/domains/inventory/lots';
import {
  loadPreConfirmUnitCosts,
  recordInvoicePriceChangeActivities,
} from '@/lib/domains/suppliers/invoicePriceChangeActivity';
import { DEFAULT_PRICE_CHANGE_THRESHOLD_PCT } from '@/lib/domains/suppliers/priceChangeThreshold';

const productId = '11111111-1111-4111-8111-111111111111';

function receiptPost(input: {
  caseCost: number;
  packSize: number;
}): ReceivingLogPostInput & { productId: string } {
  return {
    itemName: 'Jalapenos',
    productId,
    casesReceived: 1,
    caseCost: input.caseCost,
    packSize: input.packSize,
    splitFactor: 1,
    retailUnit: 'each',
    marginMode: '40',
    currentRetailPrice: 10,
  };
}

function packUnitCost(post: ReceivingLogPostInput) {
  const sellable =
    post.packSize > 0 && post.splitFactor > 0 ? post.packSize / post.splitFactor : 1;
  return sellable > 0 ? post.caseCost / sellable : post.caseCost;
}

function mockTx(productRow: {
  receiveCaseCost: number | null;
  casePackSize: number | null;
  standardCost: number | null;
}) {
  const created: Array<{ oldCost: number | null; newCost: number | null }> = [];
  const tx = {
    product: {
      findMany: async () => [{ id: productId, ...productRow }],
    },
    supplierActivity: {
      create: async (input: {
        data: { oldCost: number | null; newCost: number | null };
      }) => {
        created.push(input.data);
        return input.data;
      },
    },
    $executeRaw: async () => undefined,
  };
  return { tx: tx as unknown as LotTx, created };
}

async function runPriceChange(input: {
  productRow: {
    receiveCaseCost: number | null;
    casePackSize: number | null;
    standardCost: number | null;
  };
  post: ReturnType<typeof receiptPost>;
}) {
  const { tx, created } = mockTx(input.productRow);
  const costBefore = await loadPreConfirmUnitCosts(tx, [productId]);
  await recordInvoicePriceChangeActivities({
    tx,
    supplierId: 'sup-1',
    vendorInvoiceId: null,
    invoiceRef: 'INV-1',
    actorId: 'actor-1',
    posts: [input.post],
    packUnitCost,
    costBefore,
    priceChangeThresholdPct: DEFAULT_PRICE_CHANGE_THRESHOLD_PCT,
  });
  return created;
}

test('case-to-unit transition with unchanged case cost does not log bogus -90% drop', async () => {
  const created = await runPriceChange({
    productRow: {
      receiveCaseCost: null,
      casePackSize: 1,
      standardCost: 36.5,
    },
    post: receiptPost({ caseCost: 36.5, packSize: 10 }),
  });
  assert.equal(created.length, 0);
});

test('real case price increase during pack transition logs normalized unit costs', async () => {
  const created = await runPriceChange({
    productRow: {
      receiveCaseCost: null,
      casePackSize: 1,
      standardCost: 36.5,
    },
    post: receiptPost({ caseCost: 48, packSize: 10 }),
  });
  assert.equal(created.length, 1);
  assert.equal(created[0]?.oldCost, 3.65);
  assert.equal(created[0]?.newCost, 4.8);
});

test('normal per-unit price change still logs normalized costs', async () => {
  const created = await runPriceChange({
    productRow: {
      receiveCaseCost: 36.5,
      casePackSize: 10,
      standardCost: 36.5,
    },
    post: receiptPost({ caseCost: 48, packSize: 10 }),
  });
  assert.equal(created.length, 1);
  assert.equal(created[0]?.oldCost, 3.65);
  assert.equal(created[0]?.newCost, 4.8);
});