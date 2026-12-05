import assert from 'node:assert/strict';
import test from 'node:test';
import { NextRequest } from 'next/server';
import { PATCH as patchLevels } from '@/app/api/inventory/levels/route';
import { setOperationalStaffTestAuth } from '@/lib/auth/operationalStaffTestAuth';
import type { AuthSessionUser } from '@/lib/auth/staffSnapshot';
import { prisma } from '@/lib/domains/inventory/ledger';
import { readJsonResponse } from '@/lib/testing/posWebhookHttp';
import {
  canRunDbIntegrationTests,
  connectIntegrationDbOrSkip,
  isCiTestRun,
} from '@/lib/testing/databaseTestGuard';

const skip = !isCiTestRun() && !canRunDbIntegrationTests();

const staff: AuthSessionUser = {
  id: 'pricing-save',
  name: 'Admin',
  email: 'pricing-save@example.com',
  role: 'ADMIN',
  position: 'Admin',
  hourlyRate: null,
};

function patchPricing(body: Record<string, unknown>) {
  return patchLevels(
    new NextRequest('http://localhost/api/inventory/levels', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  );
}

test(
  'PATCH /api/inventory/levels saves catalog pack units and rejects a unit that is not in the catalog',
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

    const stamp = `pricing-save-${Date.now()}`;
    const product = await prisma.product.create({
      data: {
        name: `Disco Blonde Ale ${stamp}`,
        department: 'BEER_ALCOHOL',
        supplier: 'Cold Springs Brewery',
        standardCost: 3.5,
        receiveCaseCost: 3.5,
        retailPrice: 5.83,
        casePackSize: 1,
        receivePackSize: 1,
        splitFactor: 1,
        yieldMultiplier: 1,
        packMeasureUnit: 'Piece',
        yieldMeasureUnit: 'units',
      },
    });
    t.after(async () => {
      await prisma.product.deleteMany({ where: { id: product.id } });
    });

    const unknown = await readJsonResponse(
      await patchPricing({
        productId: product.id,
        packSize: 1,
        splitFactor: 1,
        yieldMultiplier: 1,
        packMeasureUnit: 'keg',
        yieldMeasureUnit: 'pc',
        retailUnit: 'pc',
        retailPrice: 5.83,
        caseCost: 3.5,
      })
    );
    assert.equal(unknown.status, 400);
    assert.equal(unknown.body.success, false);
    assert.match(String(unknown.body.error), /catalog/);

    const saved = await readJsonResponse(
      await patchPricing({
        productId: product.id,
        packSize: 1,
        splitFactor: 1,
        yieldMultiplier: 1,
        packMeasureUnit: 'case',
        yieldMeasureUnit: 'Piece',
        retailUnit: 'pc',
        retailPrice: 5.83,
        caseCost: 3.5,
      })
    );
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.equal(saved.body.success, true);

    const stored = await prisma.product.findUnique({
      where: { id: product.id },
      select: {
        packMeasureUnit: true,
        yieldMeasureUnit: true,
        packUnitId: true,
        yieldUnitId: true,
        standardCost: true,
      },
    });
    assert.equal(stored?.packMeasureUnit, 'case');
    assert.equal(stored?.yieldMeasureUnit, 'pc');
    assert.equal(typeof stored?.packUnitId, 'string');
    assert.equal(typeof stored?.yieldUnitId, 'string');
    assert.equal(stored?.standardCost, 3.5);
  }
);
