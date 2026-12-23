import assert from 'node:assert/strict';
import test from 'node:test';
import { prisma } from '@/lib/db/prisma';
import {
  canRunDbIntegrationTests,
  isFreshloopCiTestDatabase,
} from '@/lib/testing/databaseTestGuard';

test('freshloop_stamp_row_store_id has search_path=public', async (t) => {
  if (!canRunDbIntegrationTests() || !isFreshloopCiTestDatabase(process.env.DATABASE_URL)) {
    t.skip('freshloop_ci only');
    return;
  }
  const rows = await prisma.$queryRaw<{ config: string }[]>`
    SELECT pg_get_function_identity_arguments(p.oid) AS args,
           (SELECT unnest(p.proconfig)) AS config
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'freshloop_stamp_row_store_id'
  `;
  const configs = rows.map((r) => r.config).filter(Boolean);
  assert.ok(configs.some((c) => c === 'search_path=public'));
});