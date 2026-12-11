import assert from 'node:assert/strict';
import test from 'node:test';
import { buildSquareOrdersSearchBody } from '@/lib/domains/pos/square/orderSearch';

test('Square order search filters on updated_at for post-close return pickup', () => {
  const body = buildSquareOrdersSearchBody({
    locationIds: ['L1'],
    since: '2026-06-01T00:00:00.000Z',
    until: '2026-06-02T00:00:00.000Z',
  });
  const filter = (body.query as { filter: { date_time_filter: Record<string, unknown> } }).filter
    .date_time_filter;
  assert.ok(filter.updated_at);
  assert.equal((filter.updated_at as { start_at: string }).start_at, '2026-06-01T00:00:00.000Z');
  assert.equal((filter.updated_at as { end_at: string }).end_at, '2026-06-02T00:00:00.000Z');
  assert.equal(
    (body.query as { sort: { sort_field: string } }).sort.sort_field,
    'UPDATED_AT'
  );
  assert.equal(filter.closed_at, undefined);
});