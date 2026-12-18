import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { canEditDepartments, canViewDepartments } from '@/lib/auth/staffCapabilities';
import {
  DEPARTMENT_BUILT_IN_NOT_DELETED,
  isBuiltInDepartmentCode,
} from '@/lib/domains/catalog/departmentDeleteRules';
import {
  DEPARTMENT_CODE_PERMANENT,
  DEPARTMENT_CODE_TAKEN,
  departmentCodeChangeError,
  departmentUpdateFields,
  normalizeDepartmentCode,
  runDepartmentAdmin,
  type DepartmentAdminDb,
} from '@/lib/domains/catalog/departmentAdmin';
import type { DepartmentRefRecord } from '@/lib/domains/catalog/departmentRef';
import { ROLES, type RoleName } from '@/lib/utils/roles';

const PRODUCE_ID = 'd1000000-0000-4000-8000-000000000001';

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

function memoryDb(seed: DepartmentRefRecord[] = []): DepartmentAdminDb & {
  calls: string[];
  updates: Array<{ id: string; data: { name?: string; active?: boolean } }>;
} {
  const rows = seed.map((item) => ({ ...item }));
  const calls: string[] = [];
  const updates: Array<{ id: string; data: { name?: string; active?: boolean } }> = [];
  return {
    calls,
    updates,
    async ready() {
      calls.push('ready');
      return true;
    },
    async list() {
      calls.push('list');
      return rows.map((item) => ({ ...item }));
    },
    async insert(input) {
      calls.push('insert');
      const saved = row({
        id: 'd2000000-0000-4000-8000-000000000099',
        code: input.code,
        name: input.name,
        active: input.active,
        sortOrder: input.sortOrder,
      });
      rows.push(saved);
      return { ...saved };
    },
    async update(id, data) {
      calls.push('update');
      updates.push({ id, data: { ...data } });
      const index = rows.findIndex((item) => item.id === id);
      if (index < 0) return null;
      const saved = { ...rows[index], ...data };
      rows[index] = saved;
      return { ...saved };
    },
    async countReferences() {
      calls.push('countReferences');
      return 0;
    },
    async deleteIfUnused(target) {
      calls.push('deleteIfUnused');
      const index = rows.findIndex((item) => item.id === target.id);
      if (index < 0) return 'not_found';
      rows.splice(index, 1);
      return 'deleted';
    },
  };
}

test('department roles: admin edits, store manager reads, everyone else is refused', async () => {
  for (const role of ROLES) {
    assert.equal(canViewDepartments(role), role === 'ADMIN' || role === 'STORE_MANAGER', role);
    assert.equal(canEditDepartments(role), role === 'ADMIN', role);
  }
  assert.equal(canViewDepartments(null), false);
  assert.equal(canEditDepartments(undefined), false);

  const listed = [row({ id: PRODUCE_ID, code: 'PRODUCE', name: 'Produce', sortOrder: 10 })];
  for (const role of [null, ...ROLES] as Array<RoleName | null>) {
    const db = memoryDb(listed);
    const view = await runDepartmentAdmin({ role, method: 'GET', db });
    const create = await runDepartmentAdmin({
      role,
      method: 'POST',
      body: { code: 'FLORAL', name: 'Floral' },
      db,
    });
    const rename = await runDepartmentAdmin({
      role,
      method: 'PATCH',
      body: { id: PRODUCE_ID, name: 'Fresh produce' },
      db,
    });

    if (role === null) {
      assert.equal(view.status, 401);
      assert.equal(create.status, 401);
    } else if (role === 'ADMIN') {
      assert.equal(view.status, 200);
      assert.equal(create.status, 201);
      assert.equal(create.body.success, true);
      assert.equal(db.calls.includes('insert'), true);
      assert.equal(rename.status, 200);
    } else if (role === 'STORE_MANAGER') {
      assert.equal(view.status, 200);
      assert.equal(view.body.departments?.length, 1);
      assert.equal(create.status, 403);
      assert.equal(rename.status, 403);
      assert.equal(db.calls.includes('insert'), false);
      assert.equal(db.calls.includes('update'), false);
    } else {
      assert.equal(view.status, 403, role);
      assert.equal(create.status, 403, role);
      assert.equal(rename.status, 403, role);
      assert.deepEqual(db.calls, []);
    }
  }
});

test('safe delete refuses built-in departments and uses deleteIfUnused for custom rows', async () => {
  const db = memoryDb([row({ id: PRODUCE_ID, code: 'PRODUCE' })]);
  const result = await runDepartmentAdmin({ role: 'ADMIN', method: 'DELETE', body: { id: PRODUCE_ID }, db });
  assert.equal(result.status, 409);
  assert.equal(result.body.error, DEPARTMENT_BUILT_IN_NOT_DELETED);
  assert.equal(db.calls.includes('deleteIfUnused'), false);
  assert.ok(isBuiltInDepartmentCode('PRODUCE'));

  const page = fs.readFileSync(path.join(process.cwd(), 'app/admin/departments/page.tsx'), 'utf8');
  assert.equal(page.includes('export async function DELETE'), false);
  assert.equal(page.includes('.delete('), false);
  assert.equal(page.includes('deleteMany'), false);
  assert.equal(/method:\s*['"]DELETE['"]/.test(page), false);

  const admin = fs.readFileSync(path.join(process.cwd(), 'lib/domains/catalog/departmentAdmin.ts'), 'utf8');
  assert.match(admin, /deleteIfUnused/);
  assert.match(admin, /isBuiltInDepartmentCode/);

  const store = fs.readFileSync(path.join(process.cwd(), 'lib/domains/catalog/departmentAdminStore.ts'), 'utf8');
  assert.match(store, /deleteIfUnused/);
  assert.match(store, /deleteMany/);

  const table = fs.readFileSync(
    path.join(process.cwd(), 'components/features/admin/DepartmentAdminTable.tsx'),
    'utf8'
  );
  assert.match(table, /method:\s*'DELETE'/);
  assert.match(table, /isBuiltInDepartmentCode/);
});

test('department code is permanent and updates never write it', async () => {
  assert.equal(departmentCodeChangeError('PRODUCE', 'GROCERY'), DEPARTMENT_CODE_PERMANENT);
  assert.equal(departmentCodeChangeError('PRODUCE', 'produce'), null);
  const fields = departmentUpdateFields({ name: 'Fresh produce', active: false });
  assert.deepEqual(fields, { name: 'Fresh produce', active: false });
  assert.equal(Object.hasOwn(fields, 'code'), false);

  const db = memoryDb([
    row({ id: PRODUCE_ID, code: 'PRODUCE', name: 'Produce', active: true, sortOrder: 10 }),
  ]);
  const changed = await runDepartmentAdmin({
    role: 'ADMIN',
    method: 'PATCH',
    body: { id: PRODUCE_ID, code: 'GROCERY', name: 'Grocery' },
    db,
  });
  assert.equal(changed.status, 400);
  assert.equal(changed.body.error, DEPARTMENT_CODE_PERMANENT);
  assert.equal(db.updates.length, 0);
  assert.equal((await db.list())[0]?.code, 'PRODUCE');
  assert.equal((await db.list())[0]?.name, 'Produce');

  const sameCode = await runDepartmentAdmin({
    role: 'ADMIN',
    method: 'PATCH',
    body: { id: PRODUCE_ID, code: 'produce', name: 'Fresh produce' },
    db,
  });
  assert.equal(sameCode.status, 200);
  assert.equal(sameCode.body.department?.code, 'PRODUCE');
  assert.equal(sameCode.body.department?.name, 'Fresh produce');
  assert.deepEqual(db.updates.at(-1)?.data, { name: 'Fresh produce' });

  const toggled = await runDepartmentAdmin({
    role: 'ADMIN',
    method: 'PATCH',
    body: { id: PRODUCE_ID, active: false },
    db,
  });
  assert.equal(toggled.status, 200);
  assert.equal(toggled.body.department?.active, false);
  assert.equal(toggled.body.department?.code, 'PRODUCE');
  assert.deepEqual(db.updates.at(-1)?.data, { active: false });

  const restored = await runDepartmentAdmin({
    role: 'ADMIN',
    method: 'PATCH',
    body: { id: PRODUCE_ID, active: true },
    db,
  });
  assert.equal(restored.body.department?.active, true);
});

test('adding a department validates code and name', async () => {
  assert.deepEqual(normalizeDepartmentCode(' floral '), { ok: true, value: 'FLORAL' });
  assert.equal(normalizeDepartmentCode('1FLORAL').ok, false);
  assert.equal(normalizeDepartmentCode('FLORAL_').ok, false);
  assert.equal(normalizeDepartmentCode('DELI__KITCHEN').ok, false);

  const db = memoryDb([row({ id: PRODUCE_ID, code: 'PRODUCE', sortOrder: 10 })]);
  const before = await db.list();
  db.calls.length = 0;

  const floral = await runDepartmentAdmin({
    role: 'ADMIN',
    method: 'POST',
    body: { code: 'floral', name: '  Floral  ' },
    db,
  });
  assert.equal(floral.status, 201);
  assert.equal(floral.body.success, true);
  assert.equal(floral.body.department?.code, 'FLORAL');
  assert.equal(floral.body.department?.name, 'Floral');

  const duplicate = await runDepartmentAdmin({
    role: 'ADMIN',
    method: 'POST',
    body: { code: 'PRODUCE', name: 'Produce again' },
    db,
  });
  assert.equal(duplicate.status, 409);
  assert.equal(duplicate.body.error, DEPARTMENT_CODE_TAKEN);

  for (const body of [{ code: 'bad code', name: 'Bad' }, {}]) {
    const rejected = await runDepartmentAdmin({ role: 'ADMIN', method: 'POST', body, db });
    assert.equal(rejected.status, 400);
    assert.equal(rejected.body.success, false);
    assert.equal(rejected.body.department, undefined);
  }

  assert.notDeepEqual(await db.list(), before);
});

test('the department route enforces roles on the server and exposes admin create/delete UI', () => {
  const route = fs.readFileSync(path.join(process.cwd(), 'app/api/admin/departments/route.ts'), 'utf8');
  const page = fs.readFileSync(path.join(process.cwd(), 'app/admin/departments/page.tsx'), 'utf8');
  const ui = fs.readFileSync(
    path.join(process.cwd(), 'components/features/admin/DepartmentAdminTable.tsx'),
    'utf8'
  );

  const getAt = route.indexOf('export async function GET');
  const postAt = route.indexOf('export async function POST');
  const deleteAt = route.indexOf('export async function DELETE');
  const patchAt = route.indexOf('export async function PATCH');
  assert.ok(getAt >= 0 && postAt > getAt && patchAt > postAt && deleteAt > patchAt);
  assert.ok(route.indexOf('requireDepartmentViewer', getAt) < route.indexOf('runDepartmentAdmin', getAt));
  assert.ok(route.indexOf('requireDepartmentEditor', postAt) < route.indexOf('runDepartmentAdmin', postAt));
  assert.ok(route.indexOf('requireDepartmentEditor', patchAt) < route.indexOf('runDepartmentAdmin', patchAt));
  assert.ok(route.indexOf('requireDepartmentEditor', deleteAt) < route.indexOf('runDepartmentAdmin', deleteAt));
  assert.match(route, /role: actor\.role/);
  assert.match(route, /export async function DELETE/);
  assert.match(route, /admin-departments-delete/);

  const guardAt = page.indexOf('guardFreshPage');
  const loadAt = page.indexOf('loadAdminDepartments');
  assert.ok(guardAt >= 0 && loadAt > guardAt);
  assert.match(page, /canEditDepartments\(user\.role\)/);
  assert.match(ui, /method:\s*'DELETE'/);
  assert.match(ui, /Delete/);
  assert.match(ui, /Add department/);
  assert.match(ui, /DepartmentAddModal/);
  assert.match(ui, /The code stays the same/);
  assert.match(ui, /Department settings/);
  assert.match(ui, /canEdit \?/);
});
