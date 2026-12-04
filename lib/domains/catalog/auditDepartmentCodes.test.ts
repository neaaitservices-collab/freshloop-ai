import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DepartmentAuditGuardError,
  assertAuditDatabaseAllowed,
} from '@/lib/domains/catalog/auditDepartmentCodes';

const remote = 'postgresql://user:secret@db.example.com:5432/freshloop?sslmode=require';
const local = 'postgresql://user:secret@127.0.0.1:5432/freshloop_test';

test('department audit refuses a non-test database', () => {
  assert.throws(
    () => assertAuditDatabaseAllowed({ DATABASE_URL: remote }),
    (error: unknown) => {
      assert.ok(error instanceof DepartmentAuditGuardError);
      assert.match(error.message, /FRESHLOOP_ALLOW_PROD_AUDIT=1/);
      return true;
    }
  );
  assert.throws(() => assertAuditDatabaseAllowed({ DATABASE_URL: '' }), DepartmentAuditGuardError);
});

test('department audit allows a test database and an explicit override', () => {
  assert.doesNotThrow(() => assertAuditDatabaseAllowed({ DATABASE_URL: local }));
  assert.doesNotThrow(() =>
    assertAuditDatabaseAllowed({ DATABASE_URL: remote, FRESHLOOP_ALLOW_PROD_AUDIT: '1' })
  );
});
