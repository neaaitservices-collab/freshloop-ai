import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { NextRequest } from 'next/server';
import { GET as listStoresGet, POST as createStorePost } from '@/app/api/admin/stores/route';
import { PATCH as patchStore } from '@/app/api/admin/stores/[id]/route';
import { GET as activeGet, POST as activePost } from '@/app/api/admin/stores/active/route';
import { setAdminStaffTestAuth } from '@/lib/auth/adminStaffTestAuth';
import { setOperationalStaffTestAuth } from '@/lib/auth/operationalStaffTestAuth';
import type { AuthSessionUser } from '@/lib/auth/staffSnapshot';
import { ROLES, type RoleName } from '@/lib/utils/roles';
import { prisma } from '@/lib/db/prisma';
import { canRunDbIntegrationTests } from '@/lib/testing/databaseTestGuard';

function user(role: RoleName): AuthSessionUser {
  return {
    id: `stores-api-${role}`,
    name: role,
    email: `${role.toLowerCase()}@stores.test`,
    role,
    position: 'Staff',
    hourlyRate: null,
  };
}

test('source: AdminStoreSwitcher is admin-only; settings includes Stores section', () => {
  const switcher = fs.readFileSync('components/features/admin/AdminStoreSwitcher.tsx', 'utf8');
  assert.match(switcher, /activeUser\?\.role === 'ADMIN'/);
  const settings = fs.readFileSync('app/admin/settings/page.tsx', 'utf8');
  assert.match(settings, /sectionId="stores"/);
  assert.match(settings, /AdminStoresPanel/);
  assert.match(settings, /isAdmin\(user\.role\)/);
});

test('stores API: non-admin forbidden on list, create, patch, and active', async () => {
  for (const role of ROLES) {
    if (role === 'ADMIN') continue;
    setOperationalStaffTestAuth(async () => user(role));
    setAdminStaffTestAuth(async () => user(role));
    const list = await listStoresGet();
    assert.equal(list.status, 403, `GET stores ${role}`);
    const create = await createStorePost(
      new NextRequest('http://localhost/api/admin/stores', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'X' }),
      })
    );
    assert.equal(create.status, 403, `POST stores ${role}`);
    const patch = await patchStore(
      new NextRequest('http://localhost/api/admin/stores/x', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'Y' }),
      }),
      { params: Promise.resolve({ id: '00000000-0000-0000-0000-000000000099' }) }
    );
    assert.equal(patch.status, 403, `PATCH stores ${role}`);
    const active = await activeGet();
    assert.equal(active.status, 403, `GET active ${role}`);
    const switched = await activePost(
      new NextRequest('http://localhost/api/admin/stores/active', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ storeId: '00000000-0000-0000-0000-000000000099' }),
      })
    );
    assert.equal(switched.status, 403, `POST active ${role}`);
  }
  setOperationalStaffTestAuth(null);
  setAdminStaffTestAuth(null);
});

test('stores API: admin create, patch toggles, and active cookie', async (t) => {
  if (!canRunDbIntegrationTests()) {
    t.skip('DATABASE_URL not available');
    return;
  }
  setAdminStaffTestAuth(async () => user('ADMIN'));
  const stamp = Date.now();
  const createdRes = await createStorePost(
    new NextRequest('http://localhost/api/admin/stores', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: `API Store ${stamp}`, canTransferOut: true }),
    })
  );
  assert.equal(createdRes.status, 200);
  const createdJson = (await createdRes.json()) as { store: { id: string; canTransferOut: boolean } };
  const storeId = createdJson.store.id;
  t.after(async () => {
    await prisma.store.delete({ where: { id: storeId } }).catch(() => undefined);
  });
  assert.equal(createdJson.store.canTransferOut, true);

  const patchedRes = await patchStore(
    new NextRequest('http://localhost/api/admin/stores/' + storeId, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ canTransferOut: false }),
    }),
    { params: Promise.resolve({ id: storeId }) }
  );
  assert.equal(patchedRes.status, 200);
  const patchedJson = (await patchedRes.json()) as { store: { canTransferOut: boolean } };
  assert.equal(patchedJson.store.canTransferOut, false);

  const switchRes = await activePost(
    new NextRequest('http://localhost/api/admin/stores/active', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ storeId }),
    })
  );
  assert.equal(switchRes.status, 200);
  const setCookie = switchRes.headers.get('set-cookie') ?? '';
  assert.match(setCookie, /freshloop_active_store=/);
  assert.match(setCookie, /HttpOnly/i);
  assert.match(setCookie, /SameSite=Lax/i);

  const badSwitch = await activePost(
    new NextRequest('http://localhost/api/admin/stores/active', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ storeId: '00000000-0000-0000-0000-000000000001' }),
    })
  );
  assert.equal(badSwitch.status, 400);
  setAdminStaffTestAuth(null);
});