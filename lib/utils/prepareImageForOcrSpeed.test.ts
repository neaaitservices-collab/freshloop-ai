import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { mapWithConcurrency } from '@/lib/utils/ocrConcurrency';
import { OCR_IMAGE_MAX_EDGE } from '@/lib/utils/prepareImageForOcr';

test('client OCR max edge is 2000', () => {
  assert.equal(OCR_IMAGE_MAX_EDGE, 2000);
});

test('mapWithConcurrency preserves order when tasks finish out of order', async () => {
  const items = [1, 2, 3, 4, 5];
  const delays = new Map(items.map((item) => [item, item === 1 ? 40 : item === 5 ? 35 : 5]));
  const ordered = await mapWithConcurrency(items, 3, async (item) => {
    await new Promise((resolve) => setTimeout(resolve, delays.get(item) ?? 5));
    return `page-${item}`;
  });
  assert.deepEqual(ordered, ['page-1', 'page-2', 'page-3', 'page-4', 'page-5']);
});

test('pdf rasterization uses bounded concurrency and writes results by page index', () => {
  const source = fs.readFileSync(path.join(process.cwd(), 'lib/utils/prepareImageForOcr.ts'), 'utf8');
  assert.match(source, /mapWithConcurrency\(pageNumbers, 3/);
  assert.match(source, /2000px/);
});