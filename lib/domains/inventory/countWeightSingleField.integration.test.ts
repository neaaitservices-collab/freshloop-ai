import assert from 'node:assert/strict';
import test from 'node:test';
import { NextRequest } from 'next/server';
import { GET as getLevels, PATCH as patchLevels } from '@/app/api/inventory/levels/route';
import { setOperationalStaffTestAuth } from '@/lib/auth/operationalStaffTestAuth';
import type { AuthSessionUser } from '@/lib/auth/staffSnapshot';
import { prisma } from '@/lib/domains/inventory/ledger';
import { readJsonResponse } from '@/lib/testing/posWebhookHttp';
import { formatCad } from '@/lib/utils/money';
import {
  canRunDbIntegrationTests,
  connectIntegrationDbOrSkip,
  isCiTestRun,
} from '@/lib/testing/databaseTestGuard';

const skip = !isCiTestRun() && !canRunDbIntegrationTests();

const staff: AuthSessionUser = {
  id: 'count-weight-single-field',
  name: 'Admin',
  email: 'count-weight-single-field@example.com',
  role: 'ADMIN',
  position: 'Admin',
  hourlyRate: null,
};

const CASE_TO_LB =
  'Cannot convert case to lb. Pack size and split units must be the same measure type (weight, volume, or count).';

function patchPricing(body: Record<string, unknown>) {
  return patchLevels(
    new NextRequest('http://localhost/api/inventory/levels', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  );
}

function getLevel(productId: string) {
  return getLevels(
    new NextRequest(`http://localhost/api/inventory/levels?productId=${encodeURIComponent(productId)}`)
  );
}

async function createProduct(name: string, data: Record<string, unknown> = {}) {
  return prisma.product.create({
    data: {
      name,
      department: 'PRODUCE',
      standardCost: 0.45,
      receiveCaseCost: 11.25,
      retailPrice: 1,
      shelfLifeDays: 7,
      casePackSize: 1,
      receivePackSize: 1,
      splitFactor: 1,
      yieldMultiplier: 1,
      packMeasureUnit: 'each',
      yieldMeasureUnit: 'each',
      ...data,
    },
  });
}

test(
  'single conversion field saves ASPARAGUS case to lb and keeps the stored factor',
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

    const stamp = `count-weight-single-${Date.now()}`;
    const asparagus = await createProduct(`ASPARAGUS ${stamp}`, {
      receiveCaseCost: 143.5,
      standardCost: 143.5,
    });
    const beets = await createProduct(`BEETS EACH ${stamp}`, {
      receivePackSize: 25,
      casePackSize: 25,
      receiveCaseCost: 11.25,
      standardCost: 0.45,
    });
    const weightCase = await createProduct(`LB TO EACH ${stamp}`, {
      receivePackSize: 40,
      casePackSize: 40,
      packMeasureUnit: 'lb',
      yieldMeasureUnit: 'lb',
    });
    const blocked = await createProduct(`BLOCKED CASE ${stamp}`);
    t.after(async () => {
      await prisma.product.deleteMany({
        where: { id: { in: [asparagus.id, beets.id, weightCase.id, blocked.id] } },
      });
    });

    const asparagusSaved = await readJsonResponse(
      await patchPricing({
        productId: asparagus.id,
        packSize: 1,
        splitFactor: 1,
        yieldMultiplier: 11,
        packMeasureUnit: 'case',
        yieldMeasureUnit: 'lb',
        countWeightFactor: 11,
        retailUnit: 'lb',
        caseCost: 143.5,
        confirmUnitCostChange: true,
      })
    );
    assert.equal(asparagusSaved.status, 200, JSON.stringify(asparagusSaved.body));
    const asparagusLevel = asparagusSaved.body.level as {
      casePackSize?: number;
      unitCost?: number;
      yieldMultiplier?: number;
      countWeightFactor?: number | null;
    };
    assert.equal(asparagusLevel.casePackSize, 11);
    assert.equal(asparagusLevel.unitCost, 13.0455);
    assert.equal(formatCad(asparagusLevel.unitCost ?? 0), '$13.05');
    assert.equal(asparagusLevel.countWeightFactor, 11);
    assert.equal(asparagusLevel.yieldMultiplier, 11);
    const asparagusStored = await prisma.product.findUnique({
      where: { id: asparagus.id },
      select: {
        casePackSize: true,
        standardCost: true,
        yieldMultiplier: true,
        countWeightFactor: true,
      },
    });
    assert.equal(asparagusStored?.casePackSize, 11);
    assert.equal(asparagusStored?.standardCost, 13.0455);
    assert.equal(Number(asparagusStored?.countWeightFactor), 11);
    assert.equal(Number(asparagusStored?.yieldMultiplier), 11);

    const listed = await readJsonResponse(await getLevel(asparagus.id));
    assert.equal(listed.status, 200, JSON.stringify(listed.body));
    const listedLevel = listed.body.level as {
      countWeightFactor?: number | null;
      yieldMultiplier?: number;
    };
    assert.equal(listedLevel.countWeightFactor, 11);
    assert.equal(listedLevel.yieldMultiplier, 11);

    const beetsSaved = await readJsonResponse(
      await patchPricing({
        productId: beets.id,
        packSize: 25,
        splitFactor: 1,
        yieldMultiplier: 1,
        packMeasureUnit: 'each',
        yieldMeasureUnit: 'lb',
        countWeightFactor: 1,
        retailUnit: 'lb',
        caseCost: 11.25,
        confirmUnitCostChange: true,
      })
    );
    assert.equal(beetsSaved.status, 200, JSON.stringify(beetsSaved.body));
    const beetsLevel = beetsSaved.body.level as { casePackSize?: number; unitCost?: number };
    assert.equal(beetsLevel.casePackSize, 25);
    assert.equal(beetsLevel.unitCost, 0.45);

    const weightSaved = await readJsonResponse(
      await patchPricing({
        productId: weightCase.id,
        packSize: 40,
        splitFactor: 1,
        yieldMultiplier: 1,
        packMeasureUnit: 'lb',
        yieldMeasureUnit: 'each',
        countWeightFactor: 2,
        retailUnit: 'each',
        caseCost: 11.25,
        confirmUnitCostChange: true,
      })
    );
    assert.equal(weightSaved.status, 200, JSON.stringify(weightSaved.body));
    const weightLevel = weightSaved.body.level as { casePackSize?: number };
    assert.equal(weightLevel.casePackSize, 80);

    const missingFactor = await readJsonResponse(
      await patchPricing({
        productId: blocked.id,
        packSize: 1,
        splitFactor: 1,
        yieldMultiplier: 1,
        packMeasureUnit: 'case',
        yieldMeasureUnit: 'lb',
        retailUnit: 'lb',
        caseCost: 143.5,
        confirmUnitCostChange: true,
      })
    );
    assert.equal(missingFactor.status, 400);
    assert.match(String(missingFactor.body.error), /Cannot convert case to lb\. Pack size and split units must be the same measure type \(weight, volume, or count\)\./);
    assert.equal(String(missingFactor.body.error).includes(CASE_TO_LB), true);

    const followUp = await readJsonResponse(
      await patchPricing({
        productId: asparagus.id,
        packSize: 1,
        splitFactor: 1,
        yieldPct: 100,
      })
    );
    assert.equal(followUp.status, 200, JSON.stringify(followUp.body));
    const followLevel = followUp.body.level as {
      casePackSize?: number;
      countWeightFactor?: number | null;
      yieldMultiplier?: number;
    };
    assert.equal(followLevel.casePackSize, 11);
    assert.equal(followLevel.countWeightFactor, 11);
    assert.equal(followLevel.yieldMultiplier, 11);
    const followStored = await prisma.product.findUnique({
      where: { id: asparagus.id },
      select: { casePackSize: true, countWeightFactor: true, yieldMultiplier: true },
    });
    assert.equal(followStored?.casePackSize, 11);
    assert.equal(Number(followStored?.countWeightFactor), 11);
    assert.equal(Number(followStored?.yieldMultiplier), 11);
  }
);
