import assert from 'node:assert/strict';
import test from 'node:test';
import {
  invalidateLedgerReads,
  rememberLedgerRead,
  type LedgerReadOptions,
} from '@/lib/domains/inventory/ledgerCache';

test('rememberLedgerRead reuses cached value within TTL without options', async () => {
  const bucket = new Map();
  let calls = 0;
  const load = async () => {
    calls += 1;
    return { n: calls };
  };
  const a = await rememberLedgerRead(bucket, 'k', 60_000, load);
  const b = await rememberLedgerRead(bucket, 'k', 60_000, load);
  assert.equal(calls, 1);
  assert.equal(a.n, 1);
  assert.equal(b.n, 1);
});

test('rememberLedgerRead bypassCache runs loader again', async () => {
  const bucket = new Map();
  let calls = 0;
  const load = async () => {
    calls += 1;
    return calls;
  };
  const a = await rememberLedgerRead(bucket, 'k2', 60_000, load);
  const b = await rememberLedgerRead(bucket, 'k2', 60_000, load, { bypassCache: true });
  assert.equal(a, 1);
  assert.equal(b, 2);
  assert.equal(calls, 2);
});

test('after bypass, normal call returns last stored value without extra load', async () => {
  const bucket = new Map();
  let calls = 0;
  const load = async () => {
    calls += 1;
    return calls;
  };
  await rememberLedgerRead(bucket, 'k3', 60_000, load);
  await rememberLedgerRead(bucket, 'k3', 60_000, load, { bypassCache: true });
  const c = await rememberLedgerRead(bucket, 'k3', 60_000, load);
  assert.equal(c, 2);
  assert.equal(calls, 2);
});

test('four-argument rememberLedgerRead calls still work', async () => {
  const bucket = new Map();
  const value = await rememberLedgerRead(bucket, 'legacy', 60_000, async () => 'ok');
  assert.equal(value, 'ok');
});

test('invalidateLedgerReads forces reload', async () => {
  const bucket = new Map();
  let calls = 0;
  const load = async () => {
    calls += 1;
    return calls;
  };
  await rememberLedgerRead(bucket, 'inv', 60_000, load);
  invalidateLedgerReads();
  const next = await rememberLedgerRead(bucket, 'inv', 60_000, load);
  assert.equal(next, 2);
  assert.equal(calls, 2);
});

test('LedgerReadOptions type accepts bypassCache', () => {
  const opts: LedgerReadOptions = { bypassCache: true };
  assert.equal(opts.bypassCache, true);
});