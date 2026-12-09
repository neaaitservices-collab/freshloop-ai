import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { setAdminStaffTestAuth } from '@/lib/auth/adminStaffTestAuth';
import { AuthError } from '@/lib/auth/session';
import { loadRoiReport } from '@/lib/domains/executive/loadRoiReport';
import type { AuthSessionUser } from '@/lib/auth/staffSnapshot';
import type { RoleName } from '@/lib/utils/roles';

function user(role: RoleName): AuthSessionUser {
  return {
    id: `roi-${role}`,
    name: role,
    email: `${role.toLowerCase()}@example.com`,
    role,
    position: 'Staff',
    hourlyRate: null,
  };
}

test('loadRoiReport rejects anyone who is not an admin before reading the ledger', async () => {
  const source = readFileSync('lib/domains/executive/loadRoiReport.ts', 'utf8');
  const checkAt = source.indexOf('requireAdminStaff(');
  const queryAt = source.indexOf('loadRoiAggregates(');
  assert.ok(checkAt !== -1 && queryAt !== -1 && checkAt < queryAt);

  setAdminStaffTestAuth(async () => user('STORE_MANAGER'));
  try {
    await assert.rejects(() => loadRoiReport('30d'), (error: unknown) => {
      assert.ok(error instanceof AuthError);
      assert.equal((error as AuthError).status, 403);
      return true;
    });
  } finally {
    setAdminStaffTestAuth(null);
  }
});

test('owner ROI loads stored FreshLoop monthly cost without weekly labor entries', () => {
  const loader = readFileSync('lib/domains/executive/loadRoiReport.ts', 'utf8');
  const view = readFileSync('lib/domains/executive/roiView.ts', 'utf8');
  assert.equal(loader.includes('loadLaborWeeksForPeriod'), false);
  assert.equal(loader.includes('laborDollarsForPeriod'), false);
  assert.match(loader, /readFreshloopMonthlyCostUsd/);
  assert.equal(view.includes('combineWasteAndLabor'), false);
  assert.match(view, /savingsFromWasteRate/);
  assert.match(readFileSync('lib/domains/executive/roiAggregate.ts', 'utf8'), /GROUP BY/);
  assert.match(readFileSync('prisma/schema.prisma', 'utf8'), /store_labor_weeks/);
  assert.match(readFileSync('prisma/schema.prisma', 'utf8'), /freshloop_monthly_cost_cents/);
});