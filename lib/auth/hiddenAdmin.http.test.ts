import assert from 'node:assert/strict';
import test from 'node:test';
import { NextRequest } from 'next/server';
import { DELETE, PATCH } from '@/app/api/users/[id]/route';
import { GET } from '@/app/api/users/route';
import { POST as postSetupLink } from '@/app/api/users/[id]/setup-link/route';
import { setAdminStaffTestAuth } from '@/lib/auth/adminStaffTestAuth';
import { setManagerStaffTestAuth } from '@/lib/auth/managerStaffTestAuth';
import type { StaffAccountDb, StaffRecord } from '@/lib/auth/staffAccount';
import { setStaffAccountDbForTests } from '@/lib/auth/staffAccountStore';
import type { AuthSessionUser } from '@/lib/auth/staffSnapshot';
import { prisma } from '@/lib/domains/inventory/ledger';
import type { StaffUser } from '@/lib/utils/roles';

process.env.DATABASE_URL ??= 'postgresql://user:pass@127.0.0.1:1/freshloop_unused';
process.env.DIRECT_URL ??= process.env.DATABASE_URL;

const ENV_KEY = 'HIDDEN_ADMIN_EMAILS';

const SUPPORT_ID = 'support-admin-1';
const SUPPORT_EMAIL = 'admin@freshloop.test';
const OWNER_ID = 'owner-2';

function actor(
  role: 'ADMIN' | 'STORE_MANAGER',
  overrides: Partial<AuthSessionUser> = {}
): AuthSessionUser {
  return {
    id: role === 'ADMIN' ? OWNER_ID : 'manager-2',
    name: role === 'ADMIN' ? 'Store Owner' : 'Store Manager',
    email: role === 'ADMIN' ? 'owner@freshloop.test' : 'manager@freshloop.test',
    role,
    position: 'Staff',
    hourlyRate: null,
    ...overrides,
  };
}

function supportActor(): AuthSessionUser {
  return actor('ADMIN', {
    id: SUPPORT_ID,
    name: 'Support Admin',
    email: SUPPORT_EMAIL,
    position: 'Support',
  });
}

const ROSTER: StaffUser[] = [
  {
    id: OWNER_ID,
    name: 'Store Owner',
    email: 'owner@freshloop.test',
    position: 'Owner',
    role: 'ADMIN',
    hourlyRate: null,
    deactivatedAt: null,
  },
  {
    id: SUPPORT_ID,
    name: 'Support Admin',
    email: SUPPORT_EMAIL,
    position: 'Support',
    role: 'ADMIN',
    hourlyRate: null,
    deactivatedAt: null,
  },
  {
    id: 'floor-2',
    name: 'Floor',
    email: 'floor@freshloop.test',
    position: 'Floor',
    role: 'FLOOR_STAFF',
    hourlyRate: 18,
    deactivatedAt: null,
  },
];

function staffRow(overrides: Partial<StaffRecord> = {}): StaffRecord {
  return {
    id: SUPPORT_ID,
    name: 'Support Admin',
    email: SUPPORT_EMAIL,
    position: 'Support',
    role: 'ADMIN',
    credentialVersion: 1,
    deactivatedAt: null,
    ...overrides,
  };
}

function editableDb(rows: StaffRecord[]): StaffAccountDb {
  const users = rows.map((row) => ({ ...row }));
  const db: StaffAccountDb = {
    async findById(id) {
      return users.find((row) => row.id === id) ?? null;
    },
    async countActiveOwners() {
      return users.filter((row) => row.role === 'ADMIN' && !row.deactivatedAt).length;
    },
    async passwordHashFor() {
      return 'hash';
    },
    async update(id, data) {
      const row = users.find((u) => u.id === id);
      if (!row) throw new Error('missing');
      Object.assign(row, data);
      return row;
    },
    async withActiveOwnerLock(fn) {
      return fn(db);
    },
  };
  return db;
}

function installDirectoryMock() {
  const originalFindMany = prisma.user.findMany;
  const originalFindUnique = prisma.user.findUnique;
  const originalUpdate = prisma.user.update;
  const rows = ROSTER.map((user) => ({
    ...user,
    hourlyRate: user.hourlyRate ?? null,
    deactivatedAt: user.deactivatedAt ? new Date(user.deactivatedAt) : null,
  }));
  prisma.user.findMany = (async () => rows) as unknown as typeof originalFindMany;
  prisma.user.findUnique = (async (args: { where: { id?: string; email?: string } }) => {
    if (args.where.id) return rows.find((u) => u.id === args.where.id) ?? null;
    if (args.where.email) return rows.find((u) => u.email === args.where.email) ?? null;
    return null;
  }) as unknown as typeof originalFindUnique;
  prisma.user.update = (async (args: { where: { id: string }; data?: { hourlyRate?: number | null } }) => {
    const row = rows.find((u) => u.id === args.where.id);
    if (!row) throw new Error('missing user');
    if (args.data && 'hourlyRate' in args.data) {
      row.hourlyRate = args.data.hourlyRate ?? null;
    }
    return row;
  }) as unknown as typeof originalUpdate;
  const originalTokenCreate = prisma.verificationToken.create;
  const originalTokenDelete = prisma.verificationToken.deleteMany;
  const tokenCreates: unknown[] = [];
  prisma.verificationToken.deleteMany = (async () => ({ count: 0 })) as unknown as typeof originalTokenDelete;
  prisma.verificationToken.create = (async (args: { data: unknown }) => {
    tokenCreates.push(args.data);
    return args.data;
  }) as unknown as typeof originalTokenCreate;
  const cleanup = () => {
    prisma.user.findMany = originalFindMany;
    prisma.user.findUnique = originalFindUnique;
    prisma.user.update = originalUpdate;
    prisma.verificationToken.create = originalTokenCreate;
    prisma.verificationToken.deleteMany = originalTokenDelete;
  };
  return { cleanup, tokenCreates };
}

async function getUsers(includeInactive = false) {
  const url = includeInactive
    ? 'http://localhost/api/users?includeInactive=1'
    : 'http://localhost/api/users';
  const response = await GET(new NextRequest(url));
  return (await response.json()) as { success?: boolean; users?: StaffUser[] };
}

async function missingProfile404(actorUser: AuthSessionUser) {
  setManagerStaffTestAuth(async () => actorUser);
  const response = await PATCH(
    new NextRequest('http://localhost/api/users/missing-person', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Ghost', email: 'ghost@freshloop.test' }),
    }),
    { params: Promise.resolve({ id: 'missing-person' }) }
  );
  const body = (await response.json()) as { success?: boolean; error?: string };
  assert.equal(response.status, 404);
  return body;
}

test('hidden admin routes when HIDDEN_ADMIN_EMAILS is unset', async (t) => {
  const prior = process.env[ENV_KEY];
  delete process.env[ENV_KEY];
  const directory = installDirectoryMock();
  t.after(() => {
    directory.cleanup();
    setManagerStaffTestAuth(null);
    setAdminStaffTestAuth(null);
    setStaffAccountDbForTests(null);
    if (prior === undefined) delete process.env[ENV_KEY];
    else process.env[ENV_KEY] = prior;
  });

  setManagerStaffTestAuth(async () => actor('ADMIN'));
  let body = await getUsers();
  assert.equal(body.success, true);
  assert.ok(body.users?.some((u) => u.email === SUPPORT_EMAIL));

  setManagerStaffTestAuth(async () => actor('STORE_MANAGER'));
  body = await getUsers(true);
  assert.ok(body.users?.some((u) => u.email === SUPPORT_EMAIL));

  setManagerStaffTestAuth(async () => actor('ADMIN'));
  setStaffAccountDbForTests(editableDb([staffRow(), staffRow({ id: OWNER_ID, email: 'owner@freshloop.test', name: 'Store Owner' })]));
  const profile = await PATCH(
    new NextRequest(`http://localhost/api/users/${SUPPORT_ID}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Support Admin', email: SUPPORT_EMAIL }),
    }),
    { params: Promise.resolve({ id: SUPPORT_ID }) }
  );
  assert.equal(profile.status, 200);

  directory.tokenCreates.length = 0;
  setManagerStaffTestAuth(async () => actor('ADMIN'));
  const link = await postSetupLink(
    new NextRequest(`http://localhost/api/users/${SUPPORT_ID}/setup-link`, { method: 'POST' }),
    { params: Promise.resolve({ id: SUPPORT_ID }) }
  );
  assert.equal(link.status, 200);
  assert.ok(directory.tokenCreates.length > 0);
});

test('hidden admin concealed and blocked for other managers when configured', async (t) => {
  const prior = process.env[ENV_KEY];
  process.env[ENV_KEY] = SUPPORT_EMAIL;
  const directory = installDirectoryMock();
  setStaffAccountDbForTests(
    editableDb([
      staffRow(),
      staffRow({
        id: OWNER_ID,
        email: 'owner@freshloop.test',
        name: 'Store Owner',
        deactivatedAt: new Date(),
      }),
    ])
  );
  t.after(() => {
    directory.cleanup();
    setManagerStaffTestAuth(null);
    setAdminStaffTestAuth(null);
    setStaffAccountDbForTests(null);
    if (prior === undefined) delete process.env[ENV_KEY];
    else process.env[ENV_KEY] = prior;
  });

  const missingBody = await missingProfile404(actor('ADMIN'));
  const missingLink = await postSetupLink(
    new NextRequest('http://localhost/api/users/missing-person/setup-link', { method: 'POST' }),
    { params: Promise.resolve({ id: 'missing-person' }) }
  );
  const missingLinkBody = (await missingLink.json()) as { success?: boolean; error?: string };
  assert.equal(missingLink.status, 404);

  const assertHidden404 = async (
    response: Response,
    kind: 'profile' | 'setup'
  ) => {
    const payload = (await response.json()) as { success?: boolean; error?: string };
    assert.equal(response.status, 404);
    assert.equal(payload.success, false);
    if (kind === 'profile') {
      assert.deepEqual(payload, missingBody);
    } else {
      assert.deepEqual(payload, missingLinkBody);
    }
  };

  setManagerStaffTestAuth(async () => actor('ADMIN'));
  let list = await getUsers();
  assert.equal(list.users?.some((u) => u.email === SUPPORT_EMAIL), false);
  list = await getUsers(true);
  assert.equal(list.users?.some((u) => u.email === SUPPORT_EMAIL), false);

  setManagerStaffTestAuth(async () => actor('STORE_MANAGER'));
  list = await getUsers();
  assert.equal(list.users?.some((u) => u.email === SUPPORT_EMAIL), false);

  setManagerStaffTestAuth(async () => actor('ADMIN'));
  await assertHidden404(
    await PATCH(
      new NextRequest(`http://localhost/api/users/${SUPPORT_ID}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'Hacked', email: SUPPORT_EMAIL }),
      }),
      { params: Promise.resolve({ id: SUPPORT_ID }) }
    ),
    'profile'
  );

  setAdminStaffTestAuth(async () => actor('ADMIN'));
  await assertHidden404(
    await PATCH(
      new NextRequest(`http://localhost/api/users/${SUPPORT_ID}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ reactivate: true }),
      }),
      { params: Promise.resolve({ id: SUPPORT_ID }) }
    ),
    'profile'
  );

  setAdminStaffTestAuth(async () => actor('ADMIN'));
  await assertHidden404(
    await DELETE(new NextRequest(`http://localhost/api/users/${SUPPORT_ID}`, { method: 'DELETE' }), {
      params: Promise.resolve({ id: SUPPORT_ID }),
    }),
    'profile'
  );

  directory.tokenCreates.length = 0;
  setManagerStaffTestAuth(async () => actor('ADMIN'));
  await assertHidden404(
    await postSetupLink(
      new NextRequest(`http://localhost/api/users/${SUPPORT_ID}/setup-link`, { method: 'POST' }),
      { params: Promise.resolve({ id: SUPPORT_ID }) }
    ),
    'setup'
  );
  assert.equal(directory.tokenCreates.length, 0);

  setManagerStaffTestAuth(async () => supportActor());
  list = await getUsers(true);
  assert.ok(list.users?.some((u) => u.email === SUPPORT_EMAIL));
  assert.ok((list.users?.length ?? 0) >= ROSTER.length);

  setStaffAccountDbForTests(editableDb([staffRow()]));
  setManagerStaffTestAuth(async () => supportActor());
  const ownProfile = await PATCH(
    new NextRequest(`http://localhost/api/users/${SUPPORT_ID}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Support Lead', email: SUPPORT_EMAIL }),
    }),
    { params: Promise.resolve({ id: SUPPORT_ID }) }
  );
  const ownBody = (await ownProfile.json()) as { success?: boolean; user?: { name?: string } };
  assert.equal(ownProfile.status, 200);
  assert.equal(ownBody.success, true);
  assert.equal(ownBody.user?.name, 'Support Lead');
});