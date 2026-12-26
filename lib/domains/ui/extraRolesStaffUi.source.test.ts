import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

test('staff modal contains Extra roles', () => {
  const modal = readFileSync('components/features/admin/StaffEmployeeModal.tsx', 'utf8');
  assert.match(modal, /Extra roles/);
  assert.match(modal, /extraRolesEditable/);
});

test('roster renders extra role labels', () => {
  const roster = readFileSync('components/features/admin/StaffRosterCards.tsx', 'utf8');
  assert.match(roster, /user\.extraRoles/);
  assert.match(roster, /ROLE_LABELS\[extra\]/);
});

test('non-admin path does not send extraRoles', () => {
  const table = readFileSync('components/features/admin/UserManagementTable.tsx', 'utf8');
  assert.match(table, /if \(isAdmin\) \{\s*payload\.extraRoles = form\.extraRoles \?\? \[\];\s*\}/);
  assert.equal(table.includes('payload.extraRoles = form.extraRoles') && table.includes('if (isAdmin)'), true);
});
