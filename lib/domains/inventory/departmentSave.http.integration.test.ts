import assert from 'node:assert/strict';
import test from 'node:test';
import { Prisma } from '@prisma/client';
import { NextRequest } from 'next/server';
import { PATCH as patchLevels } from '@/app/api/inventory/levels/route';
import { setOperationalStaffTestAuth } from '@/lib/auth/operationalStaffTestAuth';
import type { AuthSessionUser } from '@/lib/auth/staffSnapshot';
import { DEPARTMENT_REF_IDS } from '@/lib/domains/catalog/departmentRef';
import { prisma } from '@/lib/domains/inventory/ledger';
import { getStockLevels } from '@/lib/domains/inventory/stock';
import { readJsonResponse } from '@/lib/testing/posWebhookHttp';
import {
  canRunDbIntegrationTests,
  connectIntegrationDbOrSkip,
  isCiTestRun,
} from '@/lib/testing/databaseTestGuard';

const skip = !isCiTestRun() && !canRunDbIntegrationTests();

const staff: AuthSessionUser = {
  id: 'department-save',
  name: 'Admin',
  email: 'department-save@example.com',
  role: 'ADMIN',
  position: 'Admin',
  hourlyRate: null,
};

function patchMeta(body: Record<string, unknown>) {
  return patchLevels(
    new NextRequest('http://localhost/api/inventory/levels', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  );
}

test(
  'PATCH /api/inventory/levels keeps a Produce to Pantry department change on the inventory list',
  { skip },
  async (t) => {
    let connected = true;
    await connectIntegrationDbOrSkip(() => prisma.$connect(), (message) => {
      connected = false;
      t.skip(message);
    });
    if (!connected) return;

    setOperationalStaffTestAuth(async () => staff);
    t.after(() => setOperationalStaffTestAuth(null));

    const stamp = `dept-save-${Date.now()}`;
    const product = await prisma.product.create({
      data: {
        name: `KEY LIME ${stamp}`,
        department: 'PRODUCE',
        departmentId: DEPARTMENT_REF_IDS.PRODUCE,
        supplier: 'Sprucewood Handmade Cookie Co.',
        standardCost: 1,
        retailPrice: 2,
        shelfLifeDays: 7,
      },
    });
    t.after(async () => {
      await prisma.product.deleteMany({ where: { id: product.id } });
    });

    const saved = await readJsonResponse(
      await patchMeta({
        productId: product.id,
        department: 'PANTRY',
        supplier: 'Sprucewood Handmade Cookie Co.',
        origin: null,
        pullSensitivityDays: null,
        parCases: 2,
      })
    );
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.equal(saved.body.success, true);
    const level = saved.body.level as { department?: string; category?: string };
    assert.equal(level.department, 'PANTRY');
    assert.equal(level.category, 'Pantry');

    const stored = await prisma.product.findUnique({
      where: { id: product.id },
      select: { department: true, departmentId: true },
    });
    assert.equal(stored?.department, 'PANTRY');
    assert.equal(stored?.departmentId, DEPARTMENT_REF_IDS.PANTRY);

    const spliced = await prisma.$queryRaw<Array<{ department: string }>>`
      SELECT ${Prisma.sql`p.department::text AS department`}
      FROM products p
      WHERE p.id = ${product.id}
    `;
    assert.equal(spliced[0]?.department, 'PANTRY');

    const listed = (await getStockLevels()).find((row) => row.productId === product.id);
    assert.ok(listed);
    assert.equal(listed.department, 'PANTRY');
    assert.equal(listed.category, 'Pantry');
  }
);
