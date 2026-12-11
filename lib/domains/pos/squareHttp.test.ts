import assert from 'node:assert/strict';
import test from 'node:test';
import {
  setSquareFetchForTests,
  squareApiRequest,
  SquareHttpTimeoutError,
  SQUARE_FETCH_TIMEOUT_MS,
} from '@/lib/domains/pos/square/http';

test('Square HTTP fetch times out and throws a clear error', async () => {
  const prevKey = process.env.SQUARE_APPLICATION_ID;
  process.env.SQUARE_APPLICATION_ID = 'app-id';
  setSquareFetchForTests((_url, init) => {
    return new Promise((_resolve, reject) => {
      const signal = init?.signal;
      if (!signal) return;
      signal.addEventListener('abort', () => {
        const error = new Error('Aborted');
        error.name = 'AbortError';
        reject(error);
      });
    });
  });
  try {
    await assert.rejects(
      () =>
        squareApiRequest({
          method: 'GET',
          path: '/v2/locations',
          accessToken: 'token',
        }),
      (error: unknown) => {
        assert.ok(error instanceof SquareHttpTimeoutError);
        assert.match((error as Error).message, /timed out/i);
        assert.match((error as Error).message, /15/);
        return true;
      }
    );
    assert.ok(SQUARE_FETCH_TIMEOUT_MS >= 15_000);
  } finally {
    setSquareFetchForTests(null);
    if (prevKey === undefined) delete process.env.SQUARE_APPLICATION_ID;
    else process.env.SQUARE_APPLICATION_ID = prevKey;
  }
});