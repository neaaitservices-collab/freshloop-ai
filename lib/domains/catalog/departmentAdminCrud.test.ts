import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  DEPARTMENT_BUILT_IN_NOT_DELETED,
  DEPARTMENT_IN_USE_NOT_DELETED,
  isBuiltInDepartmentCode,
} from '@/lib/domains/catalog/departmentDeleteRules';
import { DEPARTMENT_REF_IDS } from '@/lib/domains/catalog/departmentRef';
import {
  DEPARTMENT_CODE_TAKEN,
  runDepartmentAdmin,
  type DepartmentAdminDb,
} from '@/lib/domains/catalog/departmentAdmin';
import type { DepartmentRefRecord } from '@/lib/domains/catalog/departmentRef';

const PRODUCE_ID = DEPARTMENT_REF_IDS.PRODUCE;
const CUSTOM_ID = 'd2000000-0000-4000-8000-000000000099';

function row(partial: Partial<DepartmentRefRecord> & Pick<DepartmentRefRecord, 'id' | 'code'>): DepartmentRefRecord {
  return {
    name: partial.name ?? partial.code,
    active: partial.active ?? true,
    sortOrder: partial.sortOrder ?? 10,
    defaultRotationMode: null,
    defaultShelfLifeDays: null,
    defaultPullDays: null,
    ...partial,
  };
}

function memoryDb(
  seed: DepartmentRefRecord[] = [],
  options?: { referenceCounts?: Map<string, number> }
): DepartmentAdminDb & {
  rows: DepartmentRefRecord[];
  insertCallCount: number;
} {
  const rows = seed.map((item) => ({ ...item }));
  const referenceCounts = options?.referenceCounts ?? new Map<string, number>();
  let insertCallCount = 0;
  return {
    rows,
    get insertCallCount() {
      return insertCallCount;
    },
    async ready() {
      return true;
    },
    async list() {
      return rows.map((item) => ({ ...item }));
    },
    async insert(input) {
      insertCallCount += 1;
      const saved = row({
        id: CUSTOM_ID,
        code: input.code,
        name: input.name,
        active: input.active,
        sortOrder: input.sortOrder,
      });
      rows.push(saved);
      return { ...saved };
    },
    async update(id, data) {
      const index = rows.findIndex((item) => item.id === id);
      if (index < 0) return null;
      const saved = { ...rows[index], ...data };
      rows[index] = saved;
      return { ...saved };
    },
    async countReferences(target) {
      return referenceCounts.get(target.id) ?? 0;
    },
    async deleteIfUnused(target) {
      if (!rows.some((item) => item.id === target.id)) return 'not_found';
      if ((referenceCounts.get(target.id) ?? 0) > 0) return 'in_use';
      const index = rows.findIndex((item) => item.id === target.id);
      if (index < 0) return 'not_found';
      rows.splice(index, 1);
      return 'deleted';
    },
  };
}

test('POST creates custom departments with validation and role checks', async () => {
  const db = memoryDb([row({ id: PRODUCE_ID, code: 'PRODUCE', sortOrder: 10 })]);
  const created = await runDepartmentAdmin({
    role: 'ADMIN',
    method: 'POST',
    body: { code: 'floral', name: '  Floral  ' },
    db,
  });
  assert.equal(created.status, 201);
  assert.equal(created.body.success, true);
  assert.equal(created.body.department?.code, 'FLORAL');
  assert.equal(created.body.department?.name, 'Floral');
  assert.equal(created.body.department?.active, true);
  assert.equal(created.body.department?.sortOrder, 20);

  const duplicate = await runDepartmentAdmin({
    role: 'ADMIN',
    method: 'POST',
    body: { code: 'PRODUCE', name: 'Produce again' },
    db,
  });
  assert.equal(duplicate.status, 409);
  assert.equal(duplicate.body.error, DEPARTMENT_CODE_TAKEN);

  for (const body of [{ code: 'bad code', name: 'Bad' }, {}, { code: 'FLORAL', name: 'Floral', extra: true }]) {
    const rejected = await runDepartmentAdmin({ role: 'ADMIN', method: 'POST', body, db });
    assert.equal(rejected.status, 400);
  }

  const forbidden = await runDepartmentAdmin({
    role: 'STORE_MANAGER',
    method: 'POST',
    body: { code: 'FLORAL', name: 'Floral' },
    db,
  });
  assert.equal(forbidden.status, 403);

  const unsigned = await runDepartmentAdmin({
    role: null,
    method: 'POST',
    body: { code: 'FLORAL', name: 'Floral' },
    db,
  });
  assert.equal(unsigned.status, 401);
});

test('DELETE removes unused custom departments and refuses built-in or in-use rows', async () => {
  const references = new Map([[CUSTOM_ID, 0]]);
  const db = memoryDb(
    [
      row({ id: PRODUCE_ID, code: 'PRODUCE' }),
      row({ id: CUSTOM_ID, code: 'FLORAL', name: 'Floral', sortOrder: 90 }),
    ],
    { referenceCounts: references }
  );

  const removed = await runDepartmentAdmin({
    role: 'ADMIN',
    method: 'DELETE',
    body: { id: CUSTOM_ID },
    db,
  });
  assert.equal(removed.status, 200);
  assert.equal(removed.body.department?.code, 'FLORAL');
  assert.equal(db.rows.some((item) => item.id === CUSTOM_ID), false);

  references.set(CUSTOM_ID, 2);
  db.rows.push(row({ id: CUSTOM_ID, code: 'FLORAL', name: 'Floral', sortOrder: 90 }));
  const inUse = await runDepartmentAdmin({
    role: 'ADMIN',
    method: 'DELETE',
    body: { id: CUSTOM_ID },
    db,
  });
  assert.equal(inUse.status, 409);
  assert.equal(inUse.body.error, DEPARTMENT_IN_USE_NOT_DELETED);

  for (const code of Object.keys(DEPARTMENT_REF_IDS)) {
    const id = DEPARTMENT_REF_IDS[code as keyof typeof DEPARTMENT_REF_IDS];
    assert.ok(isBuiltInDepartmentCode(code));
    const builtIn = await runDepartmentAdmin({
      role: 'ADMIN',
      method: 'DELETE',
      body: { id },
      db: memoryDb([row({ id, code })]),
    });
    assert.equal(builtIn.status, 409, code);
    assert.equal(builtIn.body.error, DEPARTMENT_BUILT_IN_NOT_DELETED, code);
  }

  const missing = await runDepartmentAdmin({
    role: 'ADMIN',
    method: 'DELETE',
    body: { id: 'd2000000-0000-4000-8000-000000000088' },
    db: memoryDb([]),
  });
  assert.equal(missing.status, 404);

  const badBody = await runDepartmentAdmin({
    role: 'ADMIN',
    method: 'DELETE',
    body: { id: 'not-a-uuid' },
    db,
  });
  assert.equal(badBody.status, 400);

  assert.equal(
    (await runDepartmentAdmin({ role: 'STORE_MANAGER', method: 'DELETE', body: { id: CUSTOM_ID }, db })).status,
    403
  );
  assert.equal(
    (await runDepartmentAdmin({ role: null, method: 'DELETE', body: { id: CUSTOM_ID }, db })).status,
    401
  );
});

test('PATCH rename and active toggle still work', async () => {
  const db = memoryDb([row({ id: PRODUCE_ID, code: 'PRODUCE', name: 'Produce' })]);
  const renamed = await runDepartmentAdmin({
    role: 'ADMIN',
    method: 'PATCH',
    body: { id: PRODUCE_ID, name: 'Fresh produce' },
    db,
  });
  assert.equal(renamed.status, 200);
  assert.equal(renamed.body.department?.name, 'Fresh produce');

  const toggled = await runDepartmentAdmin({
    role: 'ADMIN',
    method: 'PATCH',
    body: { id: PRODUCE_ID, active: false },
    db,
  });
  assert.equal(toggled.status, 200);
  assert.equal(toggled.body.department?.active, false);
});

test('department admin UI and add modal wire to the API', () => {
  const table = fs.readFileSync(
    path.join(process.cwd(), 'components/features/admin/DepartmentAdminTable.tsx'),
    'utf8'
  );
  const addModal = fs.readFileSync(
    path.join(process.cwd(), 'components/features/admin/DepartmentAddModal.tsx'),
    'utf8'
  );
  assert.match(table, /Deactivate/);
  assert.match(table, /Reactivate/);
  assert.match(addModal, /method:\s*'POST'/);
  assert.match(addModal, /\/api\/admin\/departments/);
});