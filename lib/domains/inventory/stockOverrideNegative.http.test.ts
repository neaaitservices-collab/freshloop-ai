import assert from 'node:assert/strict';
import test from 'node:test';
import { NextRequest } from 'next/server';
import { PATCH as patchLevels } from '@/app/api/inventory/levels/route';
import { setOperationalStaffTestAuth } from '@/lib/auth/operationalStaffTestAuth';
import type { AuthSessionUser } from '@/lib/auth/staffSnapshot';
import { readJsonResponse } from '@/lib/testing/posWebhookHttp';

const manager: AuthSessionUser = {
  id: 'override-negative',
  name: 'Manager',
  email: 'override-negative@example.com',
  role: 'ADMIN',
  position: 'Manager',
  hourlyRate: null,
};

test('PATCH /api/inventory/levels rejects negative casesOnHand with 400', async (t) => {
  setOperationalStaffTestAuth(async () => manager);
  t.after(() => setOperationalStaffTestAuth(null));

  const before = Date.now();
  const response = await readJsonResponse(
    await patchLevels(
      new NextRequest('http://localhost/api/inventory/levels', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ productId: 'prod_missing', casesOnHand: -5 }),
      })
    )
  );
  assert.equal(response.status, 400);
  assert.equal(response.body.success, false);
  assert.match(String(response.body.error ?? ''), /negative/i);
  assert.ok(Date.now() >= before);
});