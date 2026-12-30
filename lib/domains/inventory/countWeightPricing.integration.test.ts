import assert from 'node:assert/strict';
import test from 'node:test';
import { NextRequest } from 'next/server';
import { GET as getLevels, PATCH as patchLevels } from '@/app/api/inventory/levels/route';
import { setOperationalStaffTestAuth } from '@/lib/auth/operationalStaffTestAuth';
import type { AuthSessionUser } from '@/lib/auth/staffSnapshot';
import type { CatalogUnitRecord } from '@/lib/domains/catalog/unitCatalog';
import { prisma } from '@/lib/domains/inventory/ledger';
import {
  pricingSaveBlockReason,
  pricingUnitsIssue,
} from '@/lib/domains/receiving/pricingUnits';
import { readJsonResponse } from '@/lib/testing/posWebhookHttp';
import {
  canRunDbIntegrationTests,
  connectIntegrationDbOrSkip,
  isCiTestRun,
} from '@/lib/testing/databaseTestGuard';

const skip = !isCiTestRun() && !canRunDbIntegrationTests();

const staff: AuthSessionUser = {
  id: 'count-weight-pricing',
  name: 'Admin',
  email: 'count-weight-pricing@example.com',
  role: 'ADMIN',
  position: 'Admin',
  hourlyRate: null,
};

const catalog: CatalogUnitRecord[] = [
  { id: 'unit-seed-each', name: 'Each', abbreviation: 'each', dimension: 'count', factorToBase: 1, archived: false },
  { id: 'unit-seed-bag', name: 'Bag', abbreviation: 'bag', dimension: 'container', factorToBase: 1, archived: false },
  { id: 'unit-seed-lb', name: 'Pound', abbreviation: 'lb', dimension: 'weight', factorToBase: 453.592, archived: false },
  { id: 'unit-seed-kg', name: 'Kilogram', abbreviation: 'kg', dimension: 'weight', factorToBase: 1000, archived: false },
  { id: 'unit-seed-l', name: 'Liter', abbreviation: 'L', dimension: 'volume', factorToBase: 1000, archived: false },
];

const BAG_TO_LB =
  'Cannot convert bag to lb. Pack size and split units must be the same measure type (weight, volume, or count).';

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
  'count/weight pricing saves bag and each cases as weight, rejects missing factors, and keeps same-type packs',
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

    const stamp = `count-weight-${Date.now()}`;
    const bag = await createProduct(`BEETS BAG ${stamp}`);
    const beets = await createProduct(`BEETS RED 25LB ${stamp}`, {
      unitType: 'UNIT',
      receivePackSize: 25,
      casePackSize: 25,
      packMeasureUnit: 'each',
      yieldMeasureUnit: 'each',
      receiveCaseCost: 11.25,
      standardCost: 0.45,
    });
    const weightCase = await createProduct(`WEIGHT CASE ${stamp}`, {
      receivePackSize: 40,
      casePackSize: 40,
      packMeasureUnit: 'lb',
      yieldMeasureUnit: 'lb',
    });
    const blocked = await createProduct(`BLOCKED BAG ${stamp}`);
    const volume = await createProduct(`VOLUME ${stamp}`, {
      packMeasureUnit: 'lb',
      yieldMeasureUnit: 'lb',
    });
    const sameType = await createProduct(`SAME TYPE ${stamp}`, {
      packMeasureUnit: 'kg',
      yieldMeasureUnit: 'kg',
      receivePackSize: 10,
      casePackSize: 10,
    });
    t.after(async () => {
      await prisma.product.deleteMany({
        where: { id: { in: [bag.id, beets.id, weightCase.id, blocked.id, volume.id, sameType.id] } },
      });
    });

    const bagSaved = await readJsonResponse(
      await patchPricing({
        productId: bag.id,
        packSize: 1,
        splitFactor: 1,
        yieldMultiplier: 1,
        packMeasureUnit: 'bag',
        yieldMeasureUnit: 'lb',
        countWeightFactor: 25,
        retailUnit: 'lb',
        caseCost: 11.25,
        confirmUnitCostChange: true,
      })
    );
    assert.equal(bagSaved.status, 200, JSON.stringify(bagSaved.body));
    const bagLevel = bagSaved.body.level as {
      casePackSize?: number;
      unitCost?: number;
      yieldMultiplier?: number;
      countWeightFactor?: number | null;
    };
    assert.equal(bagLevel.casePackSize, 25);
    assert.equal(bagLevel.unitCost, 0.45);
    assert.equal(bagLevel.yieldMultiplier, 25);
    assert.equal(bagLevel.countWeightFactor, 25);
    const bagStored = await prisma.product.findUnique({
      where: { id: bag.id },
      select: { casePackSize: true, standardCost: true, yieldMultiplier: true, countWeightFactor: true },
    });
    assert.equal(bagStored?.casePackSize, 25);
    assert.equal(bagStored?.standardCost, 0.45);
    assert.equal(Number(bagStored?.yieldMultiplier), 25);
    assert.equal(Number(bagStored?.countWeightFactor), 25);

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
        packMeasureUnit: 'bag',
        yieldMeasureUnit: 'lb',
        retailUnit: 'lb',
        caseCost: 11.25,
        confirmUnitCostChange: true,
      })
    );
    assert.equal(missingFactor.status, 400);
    assert.equal(missingFactor.body.error, BAG_TO_LB);

    const volumeRejected = await readJsonResponse(
      await patchPricing({
        productId: volume.id,
        packSize: 1,
        splitFactor: 1,
        yieldMultiplier: 1,
        packMeasureUnit: 'lb',
        yieldMeasureUnit: 'L',
        countWeightFactor: 2,
        retailUnit: 'L',
        caseCost: 11.25,
        confirmUnitCostChange: true,
      })
    );
    assert.equal(volumeRejected.status, 400);
    assert.match(String(volumeRejected.body.error), /Cannot convert lb to L/);

    const kgToLb = await readJsonResponse(
      await patchPricing({
        productId: sameType.id,
        packSize: 10,
        splitFactor: 1,
        yieldMultiplier: 2.20462,
        packMeasureUnit: 'kg',
        yieldMeasureUnit: 'lb',
        retailUnit: 'lb',
        caseCost: 11.25,
        confirmUnitCostChange: true,
      })
    );
    assert.equal(kgToLb.status, 200, JSON.stringify(kgToLb.body));
    const kgLevel = kgToLb.body.level as { yieldMultiplier?: number; casePackSize?: number };
    assert.equal(kgLevel.yieldMultiplier, 2.20462);
    assert.ok(Math.abs((kgLevel.casePackSize ?? 0) - 22.0462) < 0.0001);

    const lbToKg = await readJsonResponse(
      await patchPricing({
        productId: sameType.id,
        packSize: 10,
        splitFactor: 1,
        yieldMultiplier: 0.453592,
        packMeasureUnit: 'lb',
        yieldMeasureUnit: 'kg',
        retailUnit: 'kg',
        caseCost: 11.25,
        confirmUnitCostChange: true,
      })
    );
    assert.equal(lbToKg.status, 200, JSON.stringify(lbToKg.body));

    const eachToBag = await readJsonResponse(
      await patchPricing({
        productId: sameType.id,
        packSize: 12,
        splitFactor: 1,
        yieldMultiplier: 1,
        packMeasureUnit: 'each',
        yieldMeasureUnit: 'bag',
        retailUnit: 'bag',
        caseCost: 11.25,
        confirmUnitCostChange: true,
      })
    );
    assert.equal(eachToBag.status, 200, JSON.stringify(eachToBag.body));
    const eachBagLevel = eachToBag.body.level as { casePackSize?: number; countWeightFactor?: number | null };
    assert.equal(eachBagLevel.casePackSize, 12);
    assert.equal(eachBagLevel.countWeightFactor, null);

    const followUp = await readJsonResponse(
      await patchPricing({
        productId: bag.id,
        packSize: 1,
        splitFactor: 1,
        yieldPct: 100,
      })
    );
    assert.equal(followUp.status, 200, JSON.stringify(followUp.body));
    const followLevel = followUp.body.level as {
      casePackSize?: number;
      countWeightFactor?: number | null;
    };
    assert.equal(followLevel.casePackSize, 25);
    assert.equal(followLevel.countWeightFactor, 25);
    const followStored = await prisma.product.findUnique({
      where: { id: bag.id },
      select: { casePackSize: true, countWeightFactor: true, yieldMultiplier: true },
    });
    assert.equal(followStored?.casePackSize, 25);
    assert.equal(Number(followStored?.countWeightFactor), 25);
    assert.equal(Number(followStored?.yieldMultiplier), 25);

    const listed = await readJsonResponse(await getLevel(bag.id));
    assert.equal(listed.status, 200, JSON.stringify(listed.body));
    const listedLevel = listed.body.level as { countWeightFactor?: number | null };
    assert.equal(listedLevel.countWeightFactor, 25);
  }
);

test('pricing issue helpers keep the current cross-type message unless a count/weight factor is passed', () => {
  const cross = {
    packSize: 1,
    multiplier: 1,
    splitFactor: 1,
    packUnit: 'bag',
    yieldUnit: 'lb',
    catalog,
  };
  assert.equal(pricingUnitsIssue(cross), BAG_TO_LB);
  assert.equal(pricingUnitsIssue({ ...cross, countWeightFactor: 25 }), null);
  assert.equal(
    pricingSaveBlockReason({
      ...cross,
      catalogReady: true,
      loadError: null,
    }),
    BAG_TO_LB
  );
  assert.equal(
    pricingSaveBlockReason({
      ...cross,
      catalogReady: true,
      loadError: null,
      countWeightFactor: 25,
    }),
    null
  );
  assert.equal(
    pricingUnitsIssue({
      packSize: 1,
      multiplier: 1,
      splitFactor: 1,
      packUnit: 'kg',
      yieldUnit: 'ml',
      catalog: [
        ...catalog,
        { id: 'unit-seed-ml', name: 'Milliliter', abbreviation: 'ml', dimension: 'volume', factorToBase: 1, archived: false },
      ],
    }),
    'Cannot convert kg to ml. Pack size and split units must be the same measure type (weight, volume, or count).'
  );
});
