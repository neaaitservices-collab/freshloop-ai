import assert from 'node:assert/strict';
import test from 'node:test';
import { InventoryLocation, TransactionType } from '@prisma/client';
import { setAdminStaffTestAuth } from '@/lib/auth/adminStaffTestAuth';
import type { AuthSessionUser } from '@/lib/auth/staffSnapshot';
import { prisma } from '@/lib/domains/inventory/ledger';
import { loadRoiReport } from '@/lib/domains/executive/loadRoiReport';
import { roiPeriodRange } from '@/lib/domains/executive/roiPeriod';
import { scrapBucketInputsFromSettings, scrapTotalsForBucketCount } from '@/lib/domains/stats/scrapBucketEconomics';
import { PLATFORM_DEFAULTS } from '@/lib/domains/stats/platformSettingsDefaults';
import { findLatestStoreSetting } from '@/lib/domains/stats/storeSettingSelect';
import { fromCents } from '@/lib/utils/money';

const databaseUrl = process.env.DATABASE_URL?.trim() ?? '';
const hasDb = Boolean(databaseUrl) && process.env.FRESHLOOP_DB_TESTS !== '0';

const admin: AuthSessionUser = {
  id: 'roi-admin',
  name: 'Admin',
  email: 'roi-admin@example.com',
  role: 'ADMIN',
  position: 'Owner',
  hourlyRate: null,
};

test('ledger ROI prices stored waste cost and a depleted lot', { skip: !hasDb }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }

  const now = new Date(Date.UTC(2500, 5, 15, 15, 0, 0) + (Date.now() % 800) * 86_400_000);
  const window = roiPeriodRange('30d', now);
  const priorAt = new Date(window.prior.startUtc.getTime() + 36 * 60 * 60 * 1000);
  const currentAt = new Date(window.current.startUtc.getTime() + 36 * 60 * 60 * 1000);
  const stamp = `roi-ledger-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;

  const priced = await prisma.product.create({
    data: {
      name: `ROI priced ${stamp}`,
      department: 'PRODUCE',
      standardCost: 2,
      retailPrice: 5,
      shelfLifeDays: 4,
      unitType: 'UNIT',
    },
  });
  const missing = await prisma.product.create({
    data: {
      name: `ROI missing ${stamp}`,
      department: 'GROCERY',
      standardCost: 9,
      retailPrice: 12,
      shelfLifeDays: 4,
      unitType: 'UNIT',
    },
  });
  t.after(async () => {
    setAdminStaffTestAuth(null);
    const ids = [priced.id, missing.id];
    await prisma.inventoryTransaction.deleteMany({ where: { productId: { in: ids } } });
    await prisma.inventoryLot.deleteMany({ where: { productId: { in: ids } } });
    await prisma.product.deleteMany({ where: { id: { in: ids } } });
  });

  await prisma.inventoryLot.create({
    data: {
      productId: priced.id,
      location: InventoryLocation.Retail_Floor,
      qtyRemaining: 0,
      unitCostAtTime: 2,
      receivedAt: new Date(window.prior.startUtc.getTime() - 86_400_000),
    },
  });
  await prisma.inventoryTransaction.createMany({
    data: [
      {
        productId: priced.id,
        staffId: 'roi-report',
        qtyChange: -10,
        transactionType: TransactionType.Waste,
        fromLocation: InventoryLocation.Retail_Floor,
        toLocation: InventoryLocation.Waste_Bin,
        unitCostAtTime: 5,
        timestamp: priorAt,
        notes: 'Discarded',
      },
      {
        productId: priced.id,
        staffId: 'roi-report',
        qtyChange: -10,
        transactionType: TransactionType.Waste,
        fromLocation: InventoryLocation.Retail_Floor,
        toLocation: InventoryLocation.Waste_Bin,
        unitCostAtTime: 2,
        timestamp: currentAt,
        notes: 'Discarded',
      },
      {
        productId: priced.id,
        staffId: 'roi-report',
        qtyChange: 0,
        transactionType: TransactionType.Waste,
        fromLocation: InventoryLocation.Kitchen_Prep,
        toLocation: InventoryLocation.Waste_Bin,
        unitCostAtTime: 0,
        timestamp: priorAt,
        notes: 'Volumetric scrap 1 cubeta',
      },
      {
        productId: priced.id,
        staffId: 'roi-report',
        qtyChange: -100,
        transactionType: TransactionType.POS_Sale,
        fromLocation: InventoryLocation.Retail_Floor,
        toLocation: InventoryLocation.Retail_Floor,
        unitCostAtTime: 9,
        realizedLineRevenue: 500,
        timestamp: priorAt,
      },
      {
        productId: priced.id,
        staffId: 'roi-report',
        qtyChange: -100,
        transactionType: TransactionType.POS_Sale,
        fromLocation: InventoryLocation.Retail_Floor,
        toLocation: InventoryLocation.Retail_Floor,
        unitCostAtTime: 9,
        realizedLineRevenue: 500,
        timestamp: currentAt,
      },
      {
        productId: missing.id,
        staffId: 'roi-report',
        qtyChange: -4,
        transactionType: TransactionType.POS_Sale,
        fromLocation: InventoryLocation.Retail_Floor,
        toLocation: InventoryLocation.Retail_Floor,
        unitCostAtTime: 9,
        realizedLineRevenue: 40,
        timestamp: currentAt,
      },
    ],
  });

  setAdminStaffTestAuth(async () => admin);
  const report = await loadRoiReport('30d', now);
  const setting = await findLatestStoreSetting();
  const scrap = scrapTotalsForBucketCount(
    1,
    scrapBucketInputsFromSettings({
      scrapBucketVolumeL: setting?.scrapBucketVolumeL ?? PLATFORM_DEFAULTS.scrapBucketVolumeL,
      estimatedWeightPerLiterKg:
        setting?.estimatedWeightPerLiterKg ?? PLATFORM_DEFAULTS.estimatedWeightPerLiterKg,
      defaultScrapCostPerKg: setting?.defaultScrapCostPerKg ?? PLATFORM_DEFAULTS.defaultScrapCostPerKg,
    })
  ).totalDollars;
  const priorWaste = 50 + scrap;
  const currentWaste = 20;
  const currentGross = 540;
  const savedCents = Math.round(
    ((priorWaste / 500) - currentWaste / currentGross) * currentGross * 100
  );
  const saved = report.cards.find((item) => item.id === 'saved');
  const margin = report.cards.find((item) => item.id === 'margin');
  const waste = report.cards.find((item) => item.id === 'waste');
  assert.ok(saved);
  assert.ok(margin);
  assert.ok(waste);
  assert.equal(saved.value, `$${fromCents(savedCents).toFixed(2)}`);
  assert.equal(margin.value, '60.0%');
  assert.match(margin.detail, /1 sale line left out/);
  assert.equal(report.trend.ok, true);
  assert.equal(report.departments.ok, true);
  if (report.departments.ok) {
    const kitchen = report.departments.rows.find((row) => row.id === 'kitchen');
    assert.equal(kitchen?.value, '$0.00');
  }
  assert.match(waste.tooltip, /Refunds are not netted/);
});
