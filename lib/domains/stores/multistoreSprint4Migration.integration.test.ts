import assert from 'node:assert/strict';
import test from 'node:test';
import { prisma } from '@/lib/db/prisma';
import {
  canRunDbIntegrationTests,
  isFreshloopCiTestDatabase,
} from '@/lib/testing/databaseTestGuard';

test('Sprint 4 migration: invoice_ocr_drafts store_id, FK, index, trigger, backfill', async (t) => {
  if (!canRunDbIntegrationTests() || !isFreshloopCiTestDatabase(process.env.DATABASE_URL)) {
    t.skip('freshloop_ci only');
    return;
  }

  const cols = await prisma.$queryRawUnsafe<{ column_name: string }[]>(
    `SELECT column_name FROM information_schema.columns WHERE table_name = 'invoice_ocr_drafts' AND column_name = 'store_id'`
  );
  assert.equal(cols.length, 1);

  const fk = await prisma.$queryRawUnsafe<{ conname: string }[]>(
    `SELECT conname FROM pg_constraint WHERE conname = 'invoice_ocr_drafts_store_id_fkey'`
  );
  assert.equal(fk.length, 1);

  const idx = await prisma.$queryRawUnsafe<{ indexname: string }[]>(
    `SELECT indexname FROM pg_indexes WHERE tablename = 'invoice_ocr_drafts' AND indexname = 'invoice_ocr_drafts_store_id_idx'`
  );
  assert.equal(idx.length, 1);

  const trigger = await prisma.$queryRawUnsafe<{ tgname: string }[]>(
    `SELECT tgname FROM pg_trigger WHERE tgname = 'freshloop_stamp_store_id_invoice_ocr_drafts'`
  );
  assert.equal(trigger.length, 1);

  const fn = await prisma.$queryRawUnsafe<{ proconfig: string[] | null }[]>(
    `SELECT proconfig FROM pg_proc WHERE proname = 'freshloop_stamp_row_store_id'`
  );
  const config = fn[0]?.proconfig?.join(' ') ?? '';
  assert.match(config, /search_path=public/);

  const defaultStore = await prisma.store.findFirst({
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true },
  });
  if (!defaultStore) {
    t.skip('no store');
    return;
  }

  const nullDrafts = await prisma.invoiceOcrDraft.count({ where: { storeId: null } });
  assert.equal(nullDrafts, 0);

  const staff = await prisma.user.findFirst({ select: { id: true } });
  if (!staff) {
    t.skip('no staff');
    return;
  }

  const draft = await prisma.invoiceOcrDraft.create({
    data: {
      staffId: staff.id,
      payload: { vendorName: 'probe' },
      expiresAt: new Date(Date.now() + 60_000),
    },
    select: { storeId: true },
  });
  t.after(async () => {
    await prisma.invoiceOcrDraft.deleteMany({
      where: { staffId: staff.id, payload: { equals: { vendorName: 'probe' } } },
    });
  });
  assert.equal(draft.storeId, defaultStore.id);
});