import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../..');

test('staff store UI only renders for multiStore admin', () => {
  const modal = readFileSync(
    join(root, 'components/features/admin/StaffEmployeeModal.tsx'),
    'utf8'
  );
  assert.ok(modal.includes('multiStore && storeSelectAdmin'));
  const roster = readFileSync(
    join(root, 'components/features/admin/StaffRosterCards.tsx'),
    'utf8'
  );
  assert.ok(roster.includes('multiStore && user.storeName'));
});