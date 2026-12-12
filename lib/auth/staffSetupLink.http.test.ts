import assert from 'node:assert/strict';
import test from 'node:test';
import { NextRequest } from 'next/server';
import { POST as postForgotPassword } from '@/app/api/auth/forgot-password/route';
import { POST as postResetPassword } from '@/app/api/auth/reset-password/route';
import { POST as postSetupLink } from '@/app/api/users/[id]/setup-link/route';
import { decideEdgeAccess } from '@/lib/auth/edgeAccess';
import { setManagerStaffTestAuth } from '@/lib/auth/managerStaffTestAuth';
import {
  createPasswordResetToken,
  hashResetToken,
  resetPasswordWithToken,
} from '@/lib/auth/passwordReset';
import type { AuthSessionUser } from '@/lib/auth/staffSnapshot';
import { prisma } from '@/lib/db/prisma';
import type { RoleName } from '@/lib/utils/roles';
import { Role } from '@prisma/client';

process.env.DATABASE_URL ??= 'postgresql://user:pass@127.0.0.1:1/freshloop_unused';
process.env.DIRECT_URL ??= process.env.DATABASE_URL;

function actor(role: RoleName, id: string): AuthSessionUser {
  return {
    id,
    name: role,
    email: `${id}@freshloop.test`,
    role,
    position: 'Staff',
    hourlyRate: null,
  };
}

type UserRow = {
  id: string;
  email: string;
  name: string;
  role: Role;
  deactivatedAt: Date | null;
  passwordHash: string;
  credentialVersion: number;
};

type TokenRow = { identifier: string; token: string; expires: Date };

function whereIdentifier(where: unknown): string | null {
  if (!where || typeof where !== 'object') return null;
  const raw = (where as { identifier?: string | { equals?: string } }).identifier;
  if (typeof raw === 'string') return raw;
  if (raw && typeof raw === 'object' && typeof raw.equals === 'string') return raw.equals;
  return null;
}

function installPrismaAuthMocks(users: UserRow[]) {
  const tokenRows: TokenRow[] = [];
  type PrismaGlobal = { prismaClientFreshloop?: { $transaction: typeof prisma.$transaction } };
  const prismaGlobal = globalThis as unknown as PrismaGlobal;
  const originalFindUnique = prisma.user.findUnique;
  const originalUpdate = prisma.user.update;
  const originalTokenDelete = prisma.verificationToken.deleteMany;
  const originalTokenCreate = prisma.verificationToken.create;
  const originalTokenFind = prisma.verificationToken.findFirst;
  const originalTransaction = prisma.$transaction;

  prisma.user.findUnique = (async (args: { where: { id?: string; email?: string } }) => {
    if (args.where.id) return users.find((u) => u.id === args.where.id) ?? null;
    if (args.where.email) return users.find((u) => u.email === args.where.email) ?? null;
    return null;
  }) as unknown as typeof originalFindUnique;

  prisma.user.update = (async (args: {
    where: { email: string };
    data: { passwordHash?: string; credentialVersion?: { increment: number } };
  }) => {
    const user = users.find((u) => u.email === args.where.email);
    if (!user) throw new Error('missing user');
    if (args.data.passwordHash) user.passwordHash = args.data.passwordHash;
    if (args.data.credentialVersion?.increment) {
      user.credentialVersion += args.data.credentialVersion.increment;
    }
    return user;
  }) as unknown as typeof originalUpdate;

  prisma.verificationToken.deleteMany = (async (args: { where?: unknown }) => {
    const identifier = whereIdentifier(args.where);
    if (!identifier) return { count: 0 };
    const before = tokenRows.length;
    for (let i = tokenRows.length - 1; i >= 0; i -= 1) {
      if (tokenRows[i]?.identifier === identifier) tokenRows.splice(i, 1);
    }
    return { count: before - tokenRows.length };
  }) as unknown as typeof originalTokenDelete;

  prisma.verificationToken.create = (async (args: { data: TokenRow }) => {
    tokenRows.push(args.data);
    return args.data;
  }) as unknown as typeof originalTokenCreate;

  prisma.verificationToken.findFirst = (async (args: {
    where: { identifier: string; token: string };
  }) => {
    return (
      tokenRows.find(
        (row) => row.identifier === args.where.identifier && row.token === args.where.token
      ) ?? null
    );
  }) as unknown as typeof originalTokenFind;

  void prisma.user.findUnique({ where: { id: '__warm__' } }).catch(() => null);

  const transactionMock = (async (fn: (tx: typeof prisma) => Promise<boolean>) =>
    fn(prisma)) as unknown as typeof originalTransaction;
  prisma.$transaction = transactionMock;
  if (prismaGlobal.prismaClientFreshloop) {
    prismaGlobal.prismaClientFreshloop.$transaction =
      transactionMock as typeof prismaGlobal.prismaClientFreshloop.$transaction;
  }

  const cleanup = () => {
    prisma.user.findUnique = originalFindUnique;
    prisma.user.update = originalUpdate;
    prisma.verificationToken.deleteMany = originalTokenDelete;
    prisma.verificationToken.create = originalTokenCreate;
    prisma.verificationToken.findFirst = originalTokenFind;
    prisma.$transaction = originalTransaction;
    if (prismaGlobal.prismaClientFreshloop) {
      prismaGlobal.prismaClientFreshloop.$transaction =
        originalTransaction as typeof prismaGlobal.prismaClientFreshloop.$transaction;
    }
    tokenRows.length = 0;
  };

  return { cleanup, tokenRows };
}

function setupContext(id: string) {
  return { params: Promise.resolve({ id }) };
}

test('POST /api/users/[id]/setup-link authorization and responses', async (t) => {
  const users: UserRow[] = [
    {
      id: 'owner-1',
      email: 'owner@freshloop.test',
      name: 'Owner',
      role: 'ADMIN',
      deactivatedAt: null,
      passwordHash: 'hash',
      credentialVersion: 1,
    },
    {
      id: 'manager-1',
      email: 'manager@freshloop.test',
      name: 'Manager',
      role: 'STORE_MANAGER',
      deactivatedAt: null,
      passwordHash: 'hash',
      credentialVersion: 1,
    },
    {
      id: 'floor-1',
      email: 'floor@freshloop.test',
      name: 'Floor',
      role: 'FLOOR_STAFF',
      deactivatedAt: null,
      passwordHash: 'hash',
      credentialVersion: 1,
    },
    {
      id: 'off-1',
      email: 'off@freshloop.test',
      name: 'Off',
      role: 'FLOOR_STAFF',
      deactivatedAt: new Date(),
      passwordHash: 'hash',
      credentialVersion: 1,
    },
  ];
  const { cleanup: restore } = installPrismaAuthMocks(users);
  t.after(() => {
    restore();
    setManagerStaffTestAuth(null);
  });

  async function call(actorUser: AuthSessionUser | null, targetId: string) {
    setManagerStaffTestAuth(actorUser ? async () => actorUser : null);
    const response = await postSetupLink(
      new NextRequest(`http://localhost/api/users/${targetId}/setup-link`, { method: 'POST' }),
      setupContext(targetId)
    );
    return response.json() as Promise<{
      success?: boolean;
      setupUrl?: string;
      setupEmailSent?: boolean;
      error?: string;
    }>;
  }

  await t.test('owner gets setup link for floor staff', async () => {
    const body = await call(actor('ADMIN', 'owner-1'), 'floor-1');
    assert.equal(body.success, true);
    assert.match(body.setupUrl ?? '', /\/reset-password\?/);
    assert.match(body.setupUrl ?? '', /email=/);
    assert.match(body.setupUrl ?? '', /token=/);
    assert.equal(body.setupEmailSent, false);
  });

  await t.test('store manager gets link for floor staff', async () => {
    const body = await call(actor('STORE_MANAGER', 'manager-1'), 'floor-1');
    assert.equal(body.success, true);
    assert.equal(typeof body.setupUrl, 'string');
  });

  await t.test('store manager cannot issue link for owner', async () => {
    setManagerStaffTestAuth(async () => actor('STORE_MANAGER', 'manager-1'));
    const response = await postSetupLink(
      new NextRequest('http://localhost/api/users/owner-1/setup-link', { method: 'POST' }),
      setupContext('owner-1')
    );
    const body = (await response.json()) as { success?: boolean; error?: string };
    assert.equal(response.status, 403);
    assert.equal(body.success, false);
  });

  await t.test('store manager cannot issue link for another manager', async () => {
    setManagerStaffTestAuth(async () => actor('STORE_MANAGER', 'manager-1'));
    const response = await postSetupLink(
      new NextRequest('http://localhost/api/users/manager-1/setup-link', { method: 'POST' }),
      setupContext('manager-1')
    );
    const body = (await response.json()) as { success?: boolean };
    assert.equal(response.status, 403);
    assert.equal(body.success, false);
  });

  await t.test('deactivated target returns 409', async () => {
    setManagerStaffTestAuth(async () => actor('ADMIN', 'owner-1'));
    const response = await postSetupLink(
      new NextRequest('http://localhost/api/users/off-1/setup-link', { method: 'POST' }),
      setupContext('off-1')
    );
    const body = (await response.json()) as { success?: boolean };
    assert.equal(response.status, 409);
    assert.equal(body.success, false);
  });

  await t.test('missing user returns 404', async () => {
    setManagerStaffTestAuth(async () => actor('ADMIN', 'owner-1'));
    const response = await postSetupLink(
      new NextRequest('http://localhost/api/users/missing/setup-link', { method: 'POST' }),
      setupContext('missing')
    );
    const body = (await response.json()) as { success?: boolean };
    assert.equal(response.status, 404);
    assert.equal(body.success, false);
  });

  await t.test('floor staff actor is forbidden', async () => {
    setManagerStaffTestAuth(async () => actor('FLOOR_STAFF', 'floor-1'));
    const response = await postSetupLink(
      new NextRequest('http://localhost/api/users/floor-1/setup-link', { method: 'POST' }),
      setupContext('floor-1')
    );
    assert.equal(response.status, 403);
  });
});

test('setup password tokens work once and newest link wins', async (t) => {
  const users: UserRow[] = [
    {
      id: 'floor-1',
      email: 'floor@freshloop.test',
      name: 'Floor',
      role: 'FLOOR_STAFF',
      deactivatedAt: null,
      passwordHash: 'old-hash',
      credentialVersion: 1,
    },
  ];
  const { cleanup: restore, tokenRows } = installPrismaAuthMocks(users);
  t.after(restore);

  const first = await createPasswordResetToken('floor@freshloop.test');
  const second = await createPasswordResetToken('floor@freshloop.test');
  assert.ok(first && second);
  assert.notEqual(first, second);
  assert.equal(tokenRows.length, 1);
  assert.equal(tokenRows[0]?.token, hashResetToken(second));
  assert.notEqual(tokenRows[0]?.token, hashResetToken(first));

  let deleteManyCalls = 0;
  const originalDeleteMany = prisma.verificationToken.deleteMany;
  prisma.verificationToken.deleteMany = (async (args: { where?: unknown }) => {
    deleteManyCalls += 1;
    return (originalDeleteMany as (a: { where?: unknown }) => Promise<{ count: number }>)(args);
  }) as unknown as typeof originalDeleteMany;

  const okSecond = await resetPasswordWithToken({
    email: 'floor@freshloop.test',
    token: second,
    newPassword: 'new-password-2',
  });
  assert.equal(okSecond, true);
  assert.ok(deleteManyCalls >= 1);
  assert.equal(tokenRows.length, 0);

  const okSecondAgain = await resetPasswordWithToken({
    email: 'floor@freshloop.test',
    token: second,
    newPassword: 'new-password-3',
  });
  assert.equal(okSecondAgain, false);
  assert.notEqual(users[0]?.passwordHash, 'old-hash');

  const okFirstAfterSecond = await resetPasswordWithToken({
    email: 'floor@freshloop.test',
    token: first,
    newPassword: 'new-password-1',
  });
  assert.equal(okFirstAfterSecond, false);
});

type MutableEnv = { ALLOW_PUBLIC_SIGNUP?: string; NODE_ENV?: string };

test('reset-password stays public when signup is closed', async (t) => {
  const env = process.env as MutableEnv;
  const previousSignup = env.ALLOW_PUBLIC_SIGNUP;
  const previousNode = env.NODE_ENV;
  env.ALLOW_PUBLIC_SIGNUP = 'false';
  env.NODE_ENV = 'production';

  const users: UserRow[] = [
    {
      id: 'floor-1',
      email: 'floor@freshloop.test',
      name: 'Floor',
      role: 'FLOOR_STAFF',
      deactivatedAt: null,
      passwordHash: 'old-hash',
      credentialVersion: 1,
    },
  ];
  const { cleanup: restore } = installPrismaAuthMocks(users);
  t.after(() => {
    restore();
    if (previousSignup === undefined) delete env.ALLOW_PUBLIC_SIGNUP;
    else env.ALLOW_PUBLIC_SIGNUP = previousSignup;
    if (previousNode === undefined) delete env.NODE_ENV;
    else env.NODE_ENV = previousNode;
  });

  assert.deepEqual(decideEdgeAccess('/reset-password', false), { type: 'continue' });

  const rawToken = await createPasswordResetToken('floor@freshloop.test');
  assert.ok(rawToken);
  const response = await postResetPassword(
    new NextRequest('http://localhost/api/auth/reset-password', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        email: 'floor@freshloop.test',
        token: rawToken,
        password: 'Brand-New-Pass-1',
      }),
    })
  );
  const body = (await response.json()) as { success?: boolean };
  assert.equal(response.status, 200);
  assert.equal(body.success, true);
  assert.ok(hashResetToken(rawToken));
});

test('forgot-password returns generic success in production when email is not configured', async (t) => {
  const env = process.env as MutableEnv & { RESEND_API_KEY?: string };
  const previousKey = env.RESEND_API_KEY;
  const previousNode = env.NODE_ENV;
  delete env.RESEND_API_KEY;
  env.NODE_ENV = 'production';

  const users: UserRow[] = [
    {
      id: 'floor-1',
      email: 'floor@freshloop.test',
      name: 'Floor',
      role: 'FLOOR_STAFF',
      deactivatedAt: null,
      passwordHash: 'hash',
      credentialVersion: 1,
    },
  ];
  const { cleanup: restore } = installPrismaAuthMocks(users);
  t.after(() => {
    restore();
    if (previousKey === undefined) delete env.RESEND_API_KEY;
    else env.RESEND_API_KEY = previousKey;
    if (previousNode === undefined) delete env.NODE_ENV;
    else env.NODE_ENV = previousNode;
  });

  const response = await postForgotPassword(
    new NextRequest('http://localhost/api/auth/forgot-password', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.44' },
      body: JSON.stringify({ email: 'floor@freshloop.test' }),
    })
  );
  const body = (await response.json()) as {
    success?: boolean;
    message?: string;
    devResetLink?: string;
  };
  assert.equal(response.status, 200);
  assert.equal(body.success, true);
  assert.match(body.message ?? '', /registered/i);
  assert.equal(body.devResetLink, undefined);
});