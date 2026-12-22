import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

test('health route is uncacheable and still pings the database', () => {
  const health = fs.readFileSync(path.join(process.cwd(), 'app/api/health/route.ts'), 'utf8');
  assert.match(health, /'Cache-Control': 'no-store'/);
  assert.match(health, /SELECT 1/);
});

test('vercel.json uses pdx1 instead of iad1', () => {
  const vercel = fs.readFileSync(path.join(process.cwd(), 'vercel.json'), 'utf8');
  assert.match(vercel, /"pdx1"/);
  assert.equal(vercel.includes('"iad1"'), false);
});