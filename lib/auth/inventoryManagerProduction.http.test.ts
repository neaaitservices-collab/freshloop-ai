import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test, { afterEach } from 'node:test';
import { NextRequest } from 'next/server';
import { GET as getManufacturing, POST as postManufacturing } from '@/app/api/manufacturing/route';
import { GET as getBatch, POST as postBatch } from '@/app/api/manufacturing/batch/route';
import type { AuthSessionUser } from '@/lib/auth/staffSnapshot';
import type { RoleName } from '@/lib/utils/roles';
import { ManufacturingOperationStatus } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import { manufacturingBatchReferenceId } from '@/lib/domains/manufacturing/batchReference';
import { canRunDbIntegrationTests } from '@/lib/testing/databaseTestGuard';

const hasDb = canRunDbIntegrationTests();

async function seedManufacturingOperation(
  id: string,
  status: ManufacturingOperationStatus
): Promise<void> {
  await prisma.manufacturingOperation.create({
    data: {
      id,
      payloadHash: `test-${id}`,
      batchReferenceId: manufacturingBatchReferenceId(id),
      response: { phase: status },
      status,
      staffId: 'mfg-http-seed',
    },
  });
}

function setSessionUserTestAuth(auth: (() => Promise<AuthSessionUser | null>) | null) {
  (
    globalThis as { __freshloopSessionUserTestAuth?: (() => Promise<AuthSessionUser | null>) | null }
  ).__freshloopSessionUserTestAuth = auth;
}

function user(
  role: RoleName,
  extraRoles: RoleName[] = [],
  id = `mfg-http-${role}`
): AuthSessionUser {
  return {
    id,
    name: role,
    email: `${id}@example.com`,
    role,
    position: 'Staff',
    hourlyRate: null,
    extraRoles,
  };
}

function jsonPost(url: string, body: unknown) {
  return new NextRequest(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

afterEach(() => {
  setSessionUserTestAuth(null);
});

test('primary INVENTORY_MANAGER POST manufacturing and batch post/cancel/void pass auth', async () => {
  setSessionUserTestAuth(async () => user('INVENTORY_MANAGER'));
  const opId = randomUUID();

  const legacyPost = await postManufacturing(
    jsonPost('http://localhost/api/manufacturing', {
      operation_id: opId,
      recipe_id: 'recipe-1',
      batch_output: 2,
    })
  );
  assert.notEqual(legacyPost.status, 403, 'manufacturing POST should pass manufacturing gate');

  const batchPost = await postBatch(
    jsonPost('http://localhost/api/manufacturing/batch', {
      action: 'post',
      operation_id: opId,
    })
  );
  assert.notEqual(batchPost.status, 403, 'batch post should pass manufacturing gate');

  const draftId = randomUUID();
  const cancelDraft = await postBatch(
    jsonPost('http://localhost/api/manufacturing/batch', {
      action: 'void',
      operation_id: draftId,
    })
  );
  assert.notEqual(cancelDraft.status, 403, 'cancel should pass manufacturing gate');

  const postedId = randomUUID();
  const voidPosted = await postBatch(
    jsonPost('http://localhost/api/manufacturing/batch', {
      action: 'void',
      operation_id: postedId,
    })
  );
  assert.notEqual(voidPosted.status, 403, 'void posted should pass manufacturing gate');
});

test('primary INVENTORY_MANAGER cannot start, confirm, or GET manufacturing routes', async () => {
  setSessionUserTestAuth(async () => user('INVENTORY_MANAGER'));
  const opId = randomUUID();

  const start = await postBatch(
    jsonPost('http://localhost/api/manufacturing/batch', {
      action: 'start',
      operation_id: opId,
      recipe_id: 'recipe-1',
    })
  );
  assert.equal(start.status, 403);

  const confirm = await postBatch(
    jsonPost('http://localhost/api/manufacturing/batch', {
      action: 'confirm',
      operation_id: opId,
      recipe_id: 'recipe-1',
      batch_output: 2,
    })
  );
  assert.equal(confirm.status, 403);

  const getMfg = await getManufacturing();
  assert.equal(getMfg.status, 403);

  const getB = await getBatch();
  assert.equal(getB.status, 403);
});

test('INVENTORY_MANAGER with extra PRODUCTION_STAFF may start and confirm', async () => {
  setSessionUserTestAuth(async () => user('INVENTORY_MANAGER', ['PRODUCTION_STAFF']));
  const opId = randomUUID();

  const start = await postBatch(
    jsonPost('http://localhost/api/manufacturing/batch', {
      action: 'start',
      operation_id: opId,
      recipe_id: 'recipe-1',
    })
  );
  assert.notEqual(start.status, 403);

  const confirm = await postBatch(
    jsonPost('http://localhost/api/manufacturing/batch', {
      action: 'confirm',
      operation_id: opId,
      recipe_id: 'recipe-1',
      batch_output: 2,
    })
  );
  assert.notEqual(confirm.status, 403);
});

test('PRODUCTION_STAFF with extra INVENTORY_MANAGER may post on both routes', async () => {
  setSessionUserTestAuth(async () => user('PRODUCTION_STAFF', ['INVENTORY_MANAGER']));
  const opId = randomUUID();

  const legacyPost = await postManufacturing(
    jsonPost('http://localhost/api/manufacturing', {
      operation_id: opId,
      recipe_id: 'recipe-1',
      batch_output: 2,
    })
  );
  assert.notEqual(legacyPost.status, 403);

  const batchPost = await postBatch(
    jsonPost('http://localhost/api/manufacturing/batch', {
      action: 'post',
      operation_id: randomUUID(),
    })
  );
  assert.notEqual(batchPost.status, 403);
});

test('FLOOR_STAFF and RECEIVING_CLERK cannot post, cancel or void', async () => {
  for (const role of ['FLOOR_STAFF', 'RECEIVING_CLERK'] as const) {
    setSessionUserTestAuth(async () => user(role));
    const opId = randomUUID();

    const legacyPost = await postManufacturing(
      jsonPost('http://localhost/api/manufacturing', {
        operation_id: opId,
        recipe_id: 'recipe-1',
        batch_output: 2,
      })
    );
    assert.equal(legacyPost.status, 403, role);

    for (const body of [
      { action: 'post' as const, operation_id: randomUUID() },
      { action: 'void' as const, operation_id: randomUUID() },
    ]) {
      const res = await postBatch(jsonPost('http://localhost/api/manufacturing/batch', body));
      assert.equal(res.status, 403, `${role} ${body.action}`);
    }
  }
});

test('PRODUCTION_STAFF cannot post to the ledger', async () => {
  setSessionUserTestAuth(async () => user('PRODUCTION_STAFF'));
  const opId = randomUUID();

  const legacyPost = await postManufacturing(
    jsonPost('http://localhost/api/manufacturing', {
      operation_id: opId,
      recipe_id: 'recipe-1',
      batch_output: 2,
    })
  );
  assert.equal(legacyPost.status, 403);

  const batchPost = await postBatch(
    jsonPost('http://localhost/api/manufacturing/batch', {
      action: 'post',
      operation_id: randomUUID(),
    })
  );
  assert.equal(batchPost.status, 403);
});

test(
  'PRODUCTION_STAFF cannot cancel or void existing batches',
  { skip: !hasDb },
  async (t) => {
    const draftId = randomUUID();
    const postedId = randomUUID();
    t.after(async () => {
      await prisma.manufacturingOperation.deleteMany({
        where: { id: { in: [draftId, postedId] } },
      });
    });
    await seedManufacturingOperation(draftId, ManufacturingOperationStatus.draft);
    await seedManufacturingOperation(postedId, ManufacturingOperationStatus.posted);

    setSessionUserTestAuth(async () => user('PRODUCTION_STAFF'));

    const cancel = await postBatch(
      jsonPost('http://localhost/api/manufacturing/batch', {
        action: 'void',
        operation_id: draftId,
      })
    );
    assert.equal(cancel.status, 403);

    const voidPosted = await postBatch(
      jsonPost('http://localhost/api/manufacturing/batch', {
        action: 'void',
        operation_id: postedId,
      })
    );
    assert.equal(voidPosted.status, 403);
  }
);

test('DELI_CHEF may post and cancel unposted batches', async () => {
  setSessionUserTestAuth(async () => user('DELI_CHEF'));
  const opId = randomUUID();

  const legacyPost = await postManufacturing(
    jsonPost('http://localhost/api/manufacturing', {
      operation_id: opId,
      recipe_id: 'recipe-1',
      batch_output: 2,
    })
  );
  assert.notEqual(legacyPost.status, 403);

  const cancel = await postBatch(
    jsonPost('http://localhost/api/manufacturing/batch', {
      action: 'void',
      operation_id: randomUUID(),
    })
  );
  assert.notEqual(cancel.status, 403);

});

test('DELI_CHEF cannot void a posted batch', { skip: !hasDb }, async (t) => {
  const postedId = randomUUID();
  t.after(async () => {
    await prisma.manufacturingOperation.deleteMany({ where: { id: postedId } });
  });
  await seedManufacturingOperation(postedId, ManufacturingOperationStatus.posted);

  setSessionUserTestAuth(async () => user('DELI_CHEF'));
  const voidPosted = await postBatch(
    jsonPost('http://localhost/api/manufacturing/batch', {
      action: 'void',
      operation_id: postedId,
    })
  );
  assert.equal(voidPosted.status, 403);
});

test('ADMIN and STORE_MANAGER posting still works on both routes', async () => {
  for (const role of ['ADMIN', 'STORE_MANAGER'] as const) {
    setSessionUserTestAuth(async () => user(role));
    const opId = randomUUID();

    const legacyPost = await postManufacturing(
      jsonPost('http://localhost/api/manufacturing', {
        operation_id: opId,
        recipe_id: 'recipe-1',
        batch_output: 2,
      })
    );
    assert.notEqual(legacyPost.status, 403, role);

    const batchPost = await postBatch(
      jsonPost('http://localhost/api/manufacturing/batch', {
        action: 'post',
        operation_id: randomUUID(),
      })
    );
    assert.notEqual(batchPost.status, 403, role);
  }
});