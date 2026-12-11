import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

test('POS connector migration enables RLS on all three tables', () => {
  const sql = readFileSync('prisma/migrations/20261211040000_pos_connector/migration.sql', 'utf8');
  assert.match(sql, /pos_connections" ENABLE ROW LEVEL SECURITY/);
  assert.match(sql, /pos_item_matches" ENABLE ROW LEVEL SECURITY/);
  assert.match(sql, /pos_sale_imports" ENABLE ROW LEVEL SECURITY/);
  assert.match(sql, /REVOKE ALL ON TABLE public\.%I FROM %I/);
});