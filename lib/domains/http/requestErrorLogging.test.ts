import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { onRequestError, register } from '@/instrumentation';

test('instrumentation exports register and onRequestError', () => {
  assert.equal(typeof register, 'function');
  assert.equal(typeof onRequestError, 'function');
  const source = fs.readFileSync(path.join(process.cwd(), 'instrumentation.ts'), 'utf8');
  assert.match(source, /export async function onRequestError/);
  assert.match(source, /export async function register/);
});

test('onRequestError strips query tokens from logs and does not throw', async (t) => {
  const prev = process.env.NEXT_RUNTIME;
  process.env.NEXT_RUNTIME = 'nodejs';
  t.after(() => {
    if (prev === undefined) delete process.env.NEXT_RUNTIME;
    else process.env.NEXT_RUNTIME = prev;
  });

  const lines: string[] = [];
  const original = console.error;
  console.error = (line?: unknown) => {
    if (typeof line === 'string') lines.push(line);
  };
  t.after(() => {
    console.error = original;
  });

  await assert.doesNotReject(() =>
    onRequestError(
      new Error('boom'),
      { path: '/api/secret?token=abc', method: 'GET' },
      { routerKind: 'App', routePath: '/api/secret', routeType: 'route' },
    ),
  );

  const payload = lines.join('\n');
  assert.equal(payload.includes('abc'), false);
  assert.match(payload, /"scope":"request-error"/);
});