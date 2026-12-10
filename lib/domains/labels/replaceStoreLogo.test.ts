import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { runStoreLogoReplacement } from '@/lib/domains/labels/replaceStoreLogoFlow';

test('failed logo upload keeps the previous logo path untouched', async () => {
  let updated: string | null = null;
  let deleted: string | null = null;
  const result = await runStoreLogoReplacement({
    storeId: 'store-a',
    upload: { buffer: Buffer.from('x'), contentType: 'image/png', extension: 'png' },
    previousPath: 'store-a/logo.png',
    uploadFn: async () => ({ error: 'storage down' }),
    updatePathFn: async (path) => {
      updated = path;
      return null;
    },
    deleteFn: async (path) => {
      deleted = path;
      return { ok: true as const };
    },
  });
  assert.ok('error' in result);
  assert.equal(updated, null);
  assert.equal(deleted, null);
});

test('label logo replace uploads, updates settings, then deletes the previous object', () => {
  const source = fs.readFileSync('app/api/admin/settings/label-logo/route.ts', 'utf8');
  const helper = fs.readFileSync('lib/domains/labels/replaceStoreLogoFlow.ts', 'utf8');
  assert.match(source, /replaceStoreLogoUpload/);
  const uploadIdx = helper.indexOf('input.uploadFn');
  const updateIdx = helper.indexOf('input.updatePathFn');
  const deleteIdx = helper.indexOf('input.deleteFn');
  assert.ok(uploadIdx >= 0 && updateIdx > uploadIdx && deleteIdx > updateIdx);
});