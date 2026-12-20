import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { netCountVariance } from '@/lib/domains/inventory/countSessions/countVarianceSummary';

test('netCountVariance returns gain minus loss rounded to cents', () => {
  assert.equal(netCountVariance(3, 10), 7);
  assert.equal(netCountVariance(10, 3), -7);
  assert.equal(netCountVariance(5, 5), 0);
  assert.equal(netCountVariance(1.005, 2.004), 1);
});

test('countVarianceSummary SQL joins count lines without gain source rows', () => {
  const path = fileURLToPath(new URL('./countVarianceSummary.ts', import.meta.url));
  const source = readFileSync(path, 'utf8');
  assert.match(source, /'COUNT-LINE-' \|\| cl\.id/);
  assert.match(source, /COUNT_LOSS/);
  assert.match(source, /COUNT_GAIN/);
  assert.match(source, /approved_at >=/);
  assert.doesNotMatch(source, /-gain/);
});

test('unexplainedLossSinceLastApprovedCount uses session-linked loss loader', () => {
  const path = fileURLToPath(new URL('./lossReport.ts', import.meta.url));
  const source = readFileSync(path, 'utf8');
  assert.match(source, /loadCountLossForLatestApprovedSession/);
  assert.match(source, /prisma\.countSession\.findFirst/);
});