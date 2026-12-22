import assert from 'node:assert/strict';
import test from 'node:test';
import {
  countHistoryDateLabel,
  countHistoryScopeLabel,
  countRequestDueDateLabel,
  countRequestScopeLabel,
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

test('countRequestDueDateLabel formats Toronto calendar day without year', () => {
  assert.equal(countRequestDueDateLabel('2026-12-22'), 'Dec 22');
  assert.equal(countRequestDueDateLabel('2026-01-05'), 'Jan 5');
});

test('countRequestScopeLabel resolves whole store, single department, and lists', () => {
  assert.equal(countRequestScopeLabel({ scope: 'STORE', departments: [] }), 'Whole store');
  assert.equal(
    countRequestScopeLabel({ scope: 'DEPARTMENTS', departments: ['DAIRY'] }),
    'Dairy'
  );
  const names = new Map([['BEER_ALCOHOL', 'Beer & Alcohol']]);
  assert.equal(
    countRequestScopeLabel({ scope: 'DEPARTMENTS', departments: ['BEER_ALCOHOL'] }, names),
    'Beer & Alcohol'
  );
  assert.equal(
    countRequestScopeLabel({ scope: 'DEPARTMENTS', departments: ['PRODUCE', 'DAIRY'] }),
    'Produce, Dairy'
  );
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