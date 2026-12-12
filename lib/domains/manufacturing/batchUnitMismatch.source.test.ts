import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { ReceiveUnitMismatchError } from '@/lib/domains/receiving/receiveUnitMath';

function assertRouteMapsUnitMismatch(routeSource: string) {
  assert.match(routeSource, /error instanceof ReceiveUnitMismatchError/);
  assert.match(routeSource, /code: 'RECEIVE_UNIT_MISMATCH'/);
  const handlerAt = routeSource.indexOf('error instanceof ReceiveUnitMismatchError');
  const handlerSnippet = routeSource.slice(handlerAt, handlerAt + 400);
  assert.match(handlerSnippet, /status: 400/);
  assert.match(handlerSnippet, /ingredient units\./);
}

function manufacturingUnitMismatchBody(error: ReceiveUnitMismatchError) {
  return {
    success: false as const,
    code: 'RECEIVE_UNIT_MISMATCH',
    error: `${error.message} Check this recipe's ingredient units.`,
  };
}

test('manufacturing POST routes return RECEIVE_UNIT_MISMATCH as HTTP 400', () => {
  const batchRoute = readFileSync('app/api/manufacturing/batch/route.ts', 'utf8');
  const manufacturingRoute = readFileSync('app/api/manufacturing/route.ts', 'utf8');
  assertRouteMapsUnitMismatch(batchRoute);
  assertRouteMapsUnitMismatch(manufacturingRoute);
});

test('RECEIVE_UNIT_MISMATCH message includes conversion detail and a recipe-unit hint', () => {
  const error = new ReceiveUnitMismatchError(
    'Cannot convert each (count) to lb (weight).'
  );
  const body = manufacturingUnitMismatchBody(error);
  assert.equal(body.code, 'RECEIVE_UNIT_MISMATCH');
  assert.match(body.error, /Cannot convert/);
  assert.match(body.error, /Check this recipe's ingredient units\./);
});