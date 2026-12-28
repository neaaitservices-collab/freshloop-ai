import assert from 'node:assert/strict';
import test from 'node:test';
import { NextRequest } from 'next/server';
import { PATCH } from '@/app/api/receiving-dispositions/[id]/route';
import { setManagerStaffTestAuth } from '@/lib/auth/managerStaffTestAuth';
import { prisma } from '@/lib/domains/inventory/ledger';
import { canRunDbIntegrationTests } from '@/lib/testing/databaseTestGuard';
import { readJsonResponse } from '@/lib/testing/posWebhookHttp';

test('PATCH disposition saves creditReason', { skip: !canRunDbIntegrationTests() }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }

  const stamp = `cred-${Date.now()}`;
  const user = await prisma.user.create({
    data: {
      name: `Mgr ${stamp}`,
      email: `${stamp}@example.com`,
      position: 'Receiver',
      role: 'STORE_MANAGER',
    },
  });
  const disposition = await prisma.receivingDisposition.create({
    data: {
      externalLogId: `test-${stamp}`,
      itemName: 'Test',
      casesReceived: 1,
      caseCost: 2,
      reason: 'NOT_RECEIVED',
      status: 'PENDING_CREDIT',
    },
  });
  t.after(async () => {
    setManagerStaffTestAuth(null);
    await prisma.receivingDisposition.deleteMany({ where: { id: disposition.id } });
    await prisma.user.deleteMany({ where: { id: user.id } });
  });

  setManagerStaffTestAuth(async () => ({
    id: user.id,
    name: user.name,
    email: user.email,
    role: 'STORE_MANAGER',
    position: user.position,
    hourlyRate: null,
  }));

  const withReason = await readJsonResponse(
    await PATCH(
      new NextRequest(`http://localhost/api/receiving-dispositions/${disposition.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ creditReason: 'QUALITY' }),
      }),
      { params: Promise.resolve({ id: disposition.id }) }
    )
  );
  assert.equal(withReason.status, 200);
  const row = await prisma.receivingDisposition.findUnique({ where: { id: disposition.id } });
  assert.equal(row?.creditReason, 'QUALITY');
  assert.equal(row?.status, 'RESOLVED');
});

test('PATCH disposition without body still resolves', { skip: !canRunDbIntegrationTests() }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }

  const stamp = `cred-empty-${Date.now()}`;
  const user = await prisma.user.create({
    data: {
      name: `Mgr ${stamp}`,
      email: `${stamp}@example.com`,
      position: 'Receiver',
      role: 'STORE_MANAGER',
    },
  });
  const disposition = await prisma.receivingDisposition.create({
    data: {
      externalLogId: `test-empty-${stamp}`,
      itemName: 'Test',
      casesReceived: 1,
      caseCost: 2,
      reason: 'NOT_RECEIVED',
      status: 'PENDING_CREDIT',
    },
  });
  t.after(async () => {
    setManagerStaffTestAuth(null);
    await prisma.receivingDisposition.deleteMany({ where: { id: disposition.id } });
    await prisma.user.deleteMany({ where: { id: user.id } });
  });

  setManagerStaffTestAuth(async () => ({
    id: user.id,
    name: user.name,
    email: user.email,
    role: 'STORE_MANAGER',
    position: user.position,
    hourlyRate: null,
  }));

  const resolved = await readJsonResponse(
    await PATCH(
      new NextRequest(`http://localhost/api/receiving-dispositions/${disposition.id}`, {
        method: 'PATCH',
      }),
      { params: Promise.resolve({ id: disposition.id }) }
    )
  );
  assert.equal(resolved.status, 200);
  const row = await prisma.receivingDisposition.findUnique({ where: { id: disposition.id } });
  assert.equal(row?.status, 'RESOLVED');
});

test('PATCH disposition rejects invalid creditReason', { skip: !canRunDbIntegrationTests() }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }

  const stamp = `cred-bad-${Date.now()}`;
  const user = await prisma.user.create({
    data: {
      name: `Mgr ${stamp}`,
      email: `${stamp}@example.com`,
      position: 'Receiver',
      role: 'STORE_MANAGER',
    },
  });
  const disposition = await prisma.receivingDisposition.create({
    data: {
      externalLogId: `test-bad-${stamp}`,
      itemName: 'Test',
      casesReceived: 1,
      caseCost: 2,
      reason: 'NOT_RECEIVED',
      status: 'PENDING_CREDIT',
    },
  });
  t.after(async () => {
    setManagerStaffTestAuth(null);
    await prisma.receivingDisposition.deleteMany({ where: { id: disposition.id } });
    await prisma.user.deleteMany({ where: { id: user.id } });
  });

  setManagerStaffTestAuth(async () => ({
    id: user.id,
    name: user.name,
    email: user.email,
    role: 'STORE_MANAGER',
    position: user.position,
    hourlyRate: null,
  }));

  const bad = await readJsonResponse(
    await PATCH(
      new NextRequest(`http://localhost/api/receiving-dispositions/${disposition.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ creditReason: 'NOT_A_REASON' }),
      }),
      { params: Promise.resolve({ id: disposition.id }) }
    )
  );
  assert.equal(bad.status, 400);
});

test('PATCH disposition rejects receiving clerk', { skip: !canRunDbIntegrationTests() }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }

  const stamp = `cred-clerk-${Date.now()}`;
  const clerk = await prisma.user.create({
    data: {
      name: 'Clerk',
      email: `${stamp}@example.com`,
      position: 'Receiver',
      role: 'RECEIVING_CLERK',
    },
  });
  const disposition = await prisma.receivingDisposition.create({
    data: {
      externalLogId: `test-clerk-${stamp}`,
      itemName: 'Test',
      casesReceived: 1,
      caseCost: 2,
      reason: 'NOT_RECEIVED',
      status: 'PENDING_CREDIT',
    },
  });
  t.after(async () => {
    setManagerStaffTestAuth(null);
    await prisma.receivingDisposition.deleteMany({ where: { id: disposition.id } });
    await prisma.user.deleteMany({ where: { id: clerk.id } });
  });

  setManagerStaffTestAuth(async () => ({
    id: clerk.id,
    name: clerk.name,
    email: clerk.email,
    role: 'RECEIVING_CLERK',
    position: clerk.position,
    hourlyRate: null,
  }));

  const denied = await readJsonResponse(
    await PATCH(
      new NextRequest(`http://localhost/api/receiving-dispositions/${disposition.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ creditReason: 'QUALITY' }),
      }),
      { params: Promise.resolve({ id: disposition.id }) }
    )
  );
  assert.equal(denied.status, 403);
});