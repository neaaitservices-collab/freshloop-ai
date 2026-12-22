import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { runWithAiScanContext, setAiScanPageCount, getAiScanContext } from '@/lib/domains/ai/aiScanContext';
import { geminiUsageFromMetadata, recordAiScanEvent } from '@/lib/domains/ai/aiScanEvents';
import { prisma } from '@/lib/db/prisma';
import { isFreshloopCiTestDatabase } from '@/lib/testing/databaseTestGuard';

test('geminiUsageFromMetadata parses counts and nulls invalid values', () => {
  assert.deepEqual(geminiUsageFromMetadata(null), {
    promptTokens: null,
    outputTokens: null,
    totalTokens: null,
  });
  assert.deepEqual(
    geminiUsageFromMetadata({
      promptTokenCount: 10,
      candidatesTokenCount: 5,
      totalTokenCount: 15,
    }),
    { promptTokens: 10, outputTokens: 5, totalTokens: 15 },
  );
  assert.deepEqual(
    geminiUsageFromMetadata({ promptTokenCount: Number.NaN, totalTokenCount: 'bad' }),
    { promptTokens: null, outputTokens: null, totalTokens: null },
  );
});

test('recordAiScanEvent never throws when insert fails', async () => {
  const delegate = prisma.aiScanEvent as unknown as {
    create: (args: unknown) => Promise<unknown>;
  };
  const original = delegate.create;
  delegate.create = () => Promise.reject(new Error('table missing'));
  try {
    await assert.doesNotReject(() =>
      recordAiScanEvent({
        feature: 'gemini',
        userId: null,
        model: 'test',
        status: 'error',
        pageCount: null,
        promptTokens: null,
        outputTokens: null,
        totalTokens: null,
        latencyMs: 1,
        errorName: 'Error',
      }),
    );
  } finally {
    delegate.create = original;
  }
});

test('runWithAiScanContext and setAiScanPageCount expose context', async () => {
  await runWithAiScanContext(
    { feature: 'invoice_ocr', userId: 'u1', pageCount: null },
    async () => {
      assert.deepEqual(getAiScanContext(), {
        feature: 'invoice_ocr',
        userId: 'u1',
        pageCount: null,
      });
      setAiScanPageCount(3);
      assert.equal(getAiScanContext()?.pageCount, 3);
    },
  );
});

test('gemini and invoice routes wire ai scan logging', () => {
  const gemini = fs.readFileSync(path.join(process.cwd(), 'lib/domains/ai/gemini.ts'), 'utf8');
  assert.match(gemini, /recordAiScanEvent/);
  const invoice = fs.readFileSync(path.join(process.cwd(), 'app/api/invoice-ocr/route.ts'), 'utf8');
  assert.match(invoice, /runWithAiScanContext/);
  const priceLists = fs.readFileSync(
    path.join(process.cwd(), 'app/api/admin/suppliers/[id]/price-lists/route.ts'),
    'utf8',
  );
  assert.match(priceLists, /runWithAiScanContext/);
});

test('recordAiScanEvent persists a row on CI database', {
  skip: !isFreshloopCiTestDatabase(process.env.DATABASE_URL),
}, async () => {
  await recordAiScanEvent({
    feature: 'gemini',
    userId: null,
    model: 'test-model',
    status: 'ok',
    pageCount: 1,
    promptTokens: 2,
    outputTokens: 3,
    totalTokens: 5,
    latencyMs: 9,
    errorName: null,
  });
  const row = await prisma.aiScanEvent.findFirst({
    where: { model: 'test-model', latencyMs: 9 },
    orderBy: { createdAt: 'desc' },
  });
  assert.ok(row);
  assert.equal(row.feature, 'gemini');
  await prisma.aiScanEvent.delete({ where: { id: row.id } });
});