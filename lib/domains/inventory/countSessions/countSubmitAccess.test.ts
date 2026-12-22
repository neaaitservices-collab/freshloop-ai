import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  canActorSubmitCountSession,
  canSubmitCountSession,
} from '@/lib/domains/inventory/countSessions/countSubmitAccess';
import { ROLES } from '@/lib/utils/roles';

const ACTOR = 'staff-a';
const OTHER = 'staff-b';

test('canSubmitCountSession: managers may submit DRAFT regardless of assignment', () => {
  for (const role of ['ADMIN', 'STORE_MANAGER'] as const) {
    assert.equal(canSubmitCountSession({ role, status: 'DRAFT' }), true);
    assert.equal(canSubmitCountSession({ role, status: 'DRAFT', assignedToMe: false }), true);
  }
});

test('canSubmitCountSession: assignable clerks on DRAFT only when assignedToMe', () => {
  for (const role of ['FLOOR_STAFF', 'RECEIVING_CLERK'] as const) {
    assert.equal(canSubmitCountSession({ role, status: 'DRAFT', assignedToMe: true }), true);
    assert.equal(canSubmitCountSession({ role, status: 'DRAFT', assignedToMe: false }), false);
    assert.equal(canSubmitCountSession({ role, status: 'DRAFT' }), false);
  }
  assert.equal(canSubmitCountSession({ role: 'DELI_CHEF', status: 'DRAFT', assignedToMe: false }), false);
  assert.equal(canSubmitCountSession({ role: 'DELI_CHEF', status: 'DRAFT' }), false);
});

test('canSubmitCountSession: never submit when not DRAFT', () => {
  for (const role of ROLES) {
    for (const status of ['SUBMITTED', 'APPROVED', null, undefined] as const) {
      assert.equal(
        canSubmitCountSession({ role, status, assignedToMe: true }),
        false,
        `${role} ${String(status)}`
      );
    }
  }
});

test('canActorSubmitCountSession: managers always; clerks only when listed', () => {
  for (const role of ['ADMIN', 'STORE_MANAGER'] as const) {
    assert.equal(
      canActorSubmitCountSession({ role, actorId: ACTOR, assignedStaffIds: [] }),
      true
    );
  }
  for (const role of ['FLOOR_STAFF', 'RECEIVING_CLERK'] as const) {
    assert.equal(
      canActorSubmitCountSession({ role, actorId: ACTOR, assignedStaffIds: [ACTOR] }),
      true
    );
    assert.equal(
      canActorSubmitCountSession({ role, actorId: ACTOR, assignedStaffIds: [OTHER] }),
      false
    );
  }
});

test('count session PATCH route: submit for operational staff; assign/approve manager-only', () => {
  const source = readFileSync('app/api/count-sessions/[id]/route.ts', 'utf8');
  const patch = source.slice(source.indexOf('export async function PATCH'));
  assert.match(patch, /requireOperationalStaff(?:ForCountPatch)?\(\)/);
  assert.match(patch, /body\.action === 'submit'/);
  assert.match(patch, /assertCountSessionAccessById/);
  assert.match(patch, /summaryForViewer\(session/);
  assert.match(patch, /body\.action === 'assign'/);
  assert.match(patch, /body\.action === 'submit'/);
  const assignBlock = patch.slice(patch.indexOf("body.action === 'assign'"));
  assert.match(assignBlock, /requireInventoryManagerStaff\(\)/);
  const afterSubmit = patch.slice(patch.indexOf("body.action === 'submit'"));
  const approveSection = afterSubmit.slice(afterSubmit.indexOf('requireInventoryManagerStaff'));
  assert.match(approveSection, /approveCountSession/);
  const deleteFn = source.slice(source.indexOf('export async function DELETE'));
  assert.match(deleteFn, /requireInventoryManagerStaff\(\)/);
});

test('CountSessionWorkspace: submit visibility and staff confirmation banner', () => {
  const source = readFileSync('components/features/inventory/CountSessionWorkspace.tsx', 'utf8');
  assert.match(source, /canSubmitCountSession\(/);
  assert.doesNotMatch(source, /manager && session\?\.status === 'DRAFT'/);
  assert.match(source, /CountSessionReviewPanel/);
  assert.match(source, /manager && session && \(session\.status === 'SUBMITTED'/);
  assert.match(source, /Submitted for manager review\./);
  assert.match(source, /!manager && session\?\.status === 'SUBMITTED'/);
});