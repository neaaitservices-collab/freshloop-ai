import assert from 'node:assert/strict';
import test from 'node:test';
import {
  fiscalCountRequestDue,
  formatFiscalCountDueLabel,
  mergeDueLabels,
} from '@/lib/domains/inventory/countSessions/fiscalCountDue';
import { torontoYmd } from '@/lib/domains/stats/storeTime';

test('fiscal count due respects Toronto calendar day and status', () => {
  assert.equal(fiscalCountRequestDue('2026-12-16', '2026-12-15', 'OPEN'), false);
  assert.equal(fiscalCountRequestDue('2026-12-16', '2026-12-16', 'OPEN'), true);
  assert.equal(fiscalCountRequestDue('2026-12-16', '2026-12-17', 'STARTED'), true);
  assert.equal(fiscalCountRequestDue('2026-12-16', '2026-12-17', 'COMPLETED'), false);
});

test('fiscal count due label formats scope', () => {
  assert.equal(formatFiscalCountDueLabel('STORE', []), 'fiscal count — whole store');
  assert.equal(
    formatFiscalCountDueLabel('DEPARTMENTS', ['DAIRY', 'PRODUCE']),
    'fiscal count — DAIRY, PRODUCE'
  );
});

test('mergeDueLabels joins weekly, monthly and fiscal parts', () => {
  assert.equal(
    mergeDueLabels(['weekly cycle count', 'fiscal count — whole store']),
    'weekly cycle count + fiscal count — whole store'
  );
});

test('Toronto day boundary around UTC midnight', () => {
  const lateToronto = new Date('2026-03-09T04:30:00.000Z');
  const earlyToronto = new Date('2026-03-09T05:30:00.000Z');
  const ymdLate = torontoYmd(lateToronto);
  const ymdEarly = torontoYmd(earlyToronto);
  assert.equal(fiscalCountRequestDue('2026-03-09', ymdLate, 'OPEN'), ymdLate >= '2026-03-09');
  assert.equal(fiscalCountRequestDue('2026-03-09', ymdEarly, 'OPEN'), ymdEarly >= '2026-03-09');
});