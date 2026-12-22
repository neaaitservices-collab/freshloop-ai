import assert from 'node:assert/strict';
import test from 'node:test';
import {
  countHistoryDateLabel,
  countHistoryScopeLabel,
} from '@/lib/domains/inventory/countSessions/countHistoryLabel';

test('countHistoryScopeLabel prefers location, then department, then fallback', () => {
  assert.equal(
    countHistoryScopeLabel({ scopeLocation: 'Kitchen_Prep', scopeDepartment: 'PRODUCE' }),
    'Production'
  );
  assert.equal(
    countHistoryScopeLabel({ scopeLocation: null, scopeDepartment: 'PRODUCE' }),
    'Produce'
  );
  assert.equal(
    countHistoryScopeLabel({ scopeLocation: null, scopeDepartment: 'DELI_KITCHEN' }),
    'Deli / Production'
  );
  const names = new Map([['PRODUCE', 'Fresh Produce Aisle']]);
  assert.equal(
    countHistoryScopeLabel({ scopeLocation: null, scopeDepartment: 'PRODUCE' }, names),
    'Fresh Produce Aisle'
  );
  assert.equal(countHistoryScopeLabel({ scopeLocation: null, scopeDepartment: null }), 'Department');
});

test('countHistoryDateLabel picks status-appropriate timestamp and formats Toronto time', () => {
  assert.equal(
    countHistoryDateLabel({
      status: 'APPROVED',
      startedAt: '2026-12-01T10:00:00.000Z',
      submittedAt: '2026-12-01T11:00:00.000Z',
      approvedAt: '2026-12-01T12:00:00.000Z',
    }),
    'Dec 1, 7:00 AM'
  );
  assert.equal(
    countHistoryDateLabel({
      status: 'SUBMITTED',
      startedAt: '2026-12-01T10:00:00.000Z',
      submittedAt: '2026-12-01T11:00:00.000Z',
      approvedAt: null,
    }),
    'Dec 1, 6:00 AM'
  );
  assert.equal(
    countHistoryDateLabel({
      status: 'DRAFT',
      startedAt: '2026-12-01T10:00:00.000Z',
      submittedAt: null,
      approvedAt: null,
    }),
    'Dec 1, 5:00 AM'
  );
  assert.equal(
    countHistoryDateLabel({
      status: 'DRAFT',
      startedAt: 'not-a-date',
      submittedAt: null,
      approvedAt: null,
    }),
    ''
  );
});