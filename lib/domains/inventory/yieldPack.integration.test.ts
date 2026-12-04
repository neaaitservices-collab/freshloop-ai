import test from 'node:test';
import assert from 'node:assert/strict';
import { prisma } from '@/lib/domains/inventory/ledger';
import { updateCase } from '@/lib/domains/inventory/stock';
import { YieldPricingError } from '@/lib/domains/receiving/units';
import {
  canRunDbIntegrationTests,
  connectIntegrationDbOrSkip,
  isCiTestRun,
} from '@/lib/testing/databaseTestGuard';

const skipYieldDb = !isCiTestRun() && !canRunDbIntegrationTests();

test(
  'updateCase requires confirm above 50%, saves with it, and rejects cross-type units',
  { skip: skipYieldDb },
  async (t) => {
    let connected = true;
    await connectIntegrationDbOrSkip(() => prisma.$connect(), (message) => {
      connected = false;
      t.skip(message);
    });
    if (!connected) return;

    const stamp = `yield-${Date.now()}`;
    const product = await prisma.product.create({
      data: {
        name: `Yield Pack ${stamp}`,
        department: 'PRODUCE',
        standardCost: 4,
        retailPrice: 6,
        shelfLifeDays: 7,
        casePackSize: 1,
        receivePackSize: 1,
        splitFactor: 1,
        yieldMultiplier: 1,
        receiveCaseCost: 4,
      },
    });

    t.after(async () => {
      await prisma.product.deleteMany({ where: { id: product.id } });
    });

    await assert.rejects(
      () =>
        updateCase({
          productId: product.id,
          packSize: 1,
          splitFactor: 1,
          retailUnit: 'units',
          caseCost: 10,
        }),
      (error: unknown) => {
        assert.ok(error instanceof YieldPricingError);
        assert.equal(error.statusCode, 409);
        assert.equal(error.confirmRequired, true);
        return true;
      }
    );

    const unchanged = await prisma.product.findUnique({
      where: { id: product.id },
      select: { standardCost: true },
    });
    assert.equal(unchanged?.standardCost, 4);

    const confirmed = await updateCase({
      productId: product.id,
      packSize: 1,
      splitFactor: 1,
      retailUnit: 'units',
      caseCost: 10,
      confirmUnitCostChange: true,
    });
    assert.equal(confirmed.unitCost, 10);

    await assert.rejects(
      () =>
        updateCase({
          productId: product.id,
          packSize: 15,
          splitFactor: 1,
          yieldMultiplier: 1,
          packMeasureUnit: 'kg',
          yieldMeasureUnit: 'ml',
          retailUnit: 'ml',
          caseCost: 10,
          confirmUnitCostChange: true,
        }),
      (error: unknown) => {
        assert.ok(error instanceof YieldPricingError);
        assert.equal(error.confirmRequired, false);
        assert.match(error.message, /Cannot convert kg to ml/);
        return true;
      }
    );

    const reloaded = await updateCase({
      productId: product.id,
      packSize: 15,
      splitFactor: 100,
      yieldMultiplier: 1000,
      packMeasureUnit: 'kg',
      yieldMeasureUnit: 'g',
      retailUnit: 'g',
      caseCost: 58.25,
      confirmUnitCostChange: true,
    });
    assert.equal(reloaded.casePackSize, 150);
    assert.equal(reloaded.yieldMultiplier, 1000);
    assert.equal(reloaded.packMeasureUnit, 'kg');
    assert.equal(reloaded.yieldMeasureUnit, 'g');

    const stored = await prisma.product.findUnique({
      where: { id: product.id },
      select: {
        casePackSize: true,
        yieldMultiplier: true,
        packMeasureUnit: true,
        yieldMeasureUnit: true,
      },
    });
    assert.equal(stored?.casePackSize, 150);
    assert.equal(Number(stored?.yieldMultiplier), 1000);
    assert.equal(stored?.packMeasureUnit, 'kg');
    assert.equal(stored?.yieldMeasureUnit, 'g');
  }
);
