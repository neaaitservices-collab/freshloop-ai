import assert from 'node:assert/strict';
import test from 'node:test';
import { createSquareAdapter } from '@/lib/domains/pos/square/adapter';
import { fetchSquareActiveLocationIds } from '@/lib/domains/pos/square/locations';
import type { SquareApiRequestFn } from '@/lib/domains/pos/square/locations';

test('fetchSquareActiveLocationIds keeps only ACTIVE locations', async () => {
  const request = (async (input) => {
    assert.equal(input.path, '/v2/locations');
    return {
      locations: [
        { id: 'loc-active', status: 'ACTIVE' },
        { id: 'loc-inactive', status: 'INACTIVE' },
      ],
    };
  }) as SquareApiRequestFn;
  const ids = await fetchSquareActiveLocationIds('token', request);
  assert.deepEqual(ids, ['loc-active']);
});

test('fetchSales skips orders search when merchant has no active locations', async () => {
  const paths: string[] = [];
  const request = (async (input) => {
    paths.push(input.path);
    if (input.path === '/v2/locations') return { locations: [] };
    throw new Error(`Unexpected Square path: ${input.path}`);
  }) as SquareApiRequestFn;
  const adapter = createSquareAdapter({
    accessToken: 'token',
    refreshToken: null,
    storeId: 'store-1',
    resolveProduct: async () => null,
    apiRequest: request,
  });
  const sales = await adapter.fetchSales({ since: new Date('2026-01-01'), until: new Date('2026-01-02') });
  assert.deepEqual(sales, []);
  assert.deepEqual(paths, ['/v2/locations']);
});

test('fetchSales searches orders with active location ids', async () => {
  let searchBody: Record<string, unknown> | null = null;
  const request = (async (input) => {
    if (input.path === '/v2/locations') {
      return { locations: [{ id: 'L1', status: 'ACTIVE' }] };
    }
    if (input.path === '/v2/orders/search') {
      searchBody = (input.body ?? null) as Record<string, unknown> | null;
      return { orders: [] };
    }
    throw new Error(input.path);
  }) as SquareApiRequestFn;
  const adapter = createSquareAdapter({
    accessToken: 'token',
    refreshToken: null,
    storeId: 'store-1',
    resolveProduct: async () => null,
    apiRequest: request,
  });
  await adapter.fetchSales({ since: null, until: new Date() });
  assert.deepEqual(searchBody?.['location_ids'], ['L1']);
  const query = searchBody?.['query'] as {
    filter?: { date_time_filter?: { updated_at?: unknown; closed_at?: unknown } };
    sort?: { sort_field?: string };
  };
  assert.ok(query?.filter?.date_time_filter?.updated_at);
  assert.equal(query?.filter?.date_time_filter?.closed_at, undefined);
  assert.equal(query?.sort?.sort_field, 'UPDATED_AT');
});