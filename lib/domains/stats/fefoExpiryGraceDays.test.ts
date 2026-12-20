import assert from 'node:assert/strict';
import test from 'node:test';
import { NextRequest } from 'next/server';
import { PATCH } from '@/app/api/admin/settings/route';
import { setManagerStaffTestAuth } from '@/lib/auth/managerStaffTestAuth';
import type { AuthSessionUser } from '@/lib/auth/staffSnapshot';
import { prisma } from '@/lib/db/prisma';
import {
  DEFAULT_FEFO_EXPIRY_GRACE_DAYS,
  getFefoExpiryGraceDays,
  normalizeFefoExpiryGraceDays,
  saveFefoExpiryGraceDays,
} from '@/lib/domains/stats/fefoExpiryGraceDays';
import { storeSettingSafeSelect } from '@/lib/domains/stats/storeSettingSelect';
import { isFreshloopCiTestDatabase } from '@/lib/testing/databaseTestGuard';
import type { RoleName } from '@/lib/utils/roles';

const hasCiDb = isFreshloopCiTestDatabase(process.env.DATABASE_URL);

function missingColumnError(): Error {
  return Object.assign(
    new Error('The column fefo_expiry_grace_days does not exist in the current database.'),
    { code: 'P2022' }
  );
}

function settingsBody(grace?: number) {
  return {
    storeName: 'FreshLoop Independent Market',
    targetWastePct: 2.5,
    scrapBucketVolumeL: 20,
    estimatedWeightPerLiterKg: 0.65,
    defaultScrapCostPerKg: 3.5,
    defaultLaborRatePerHour: 17.6,
    pullSensitivityDays: 3 as const,
    costGuardrailVariancePct: 20,
    priceChangeThresholdPct: 8,
    defaultParCases: 2,
    ...(grace === undefined ? {} : { fefoExpiryGraceDays: grace }),
  };
}

function user(role: RoleName): AuthSessionUser {
  return {
    id: `fefo-grace-${role}`,
    name: role,
    email: `${role.toLowerCase()}@example.com`,
    role,
    position: 'Staff',
    hourlyRate: null,
  };
}

test('normalizeFefoExpiryGraceDays defaults, clamps, and rounds', () => {
  assert.equal(normalizeFefoExpiryGraceDays(undefined), DEFAULT_FEFO_EXPIRY_GRACE_DAYS);
  assert.equal(normalizeFefoExpiryGraceDays(null), DEFAULT_FEFO_EXPIRY_GRACE_DAYS);
  assert.equal(normalizeFefoExpiryGraceDays(''), DEFAULT_FEFO_EXPIRY_GRACE_DAYS);
  assert.equal(normalizeFefoExpiryGraceDays('nope'), DEFAULT_FEFO_EXPIRY_GRACE_DAYS);
  assert.equal(normalizeFefoExpiryGraceDays(Number.NaN), DEFAULT_FEFO_EXPIRY_GRACE_DAYS);
  assert.equal(normalizeFefoExpiryGraceDays(0), 0);
  assert.equal(normalizeFefoExpiryGraceDays(30), 30);
  assert.equal(normalizeFefoExpiryGraceDays(2.4), 2);
  assert.equal(normalizeFefoExpiryGraceDays(2.6), 3);
  assert.equal(normalizeFefoExpiryGraceDays(-4), 0);
  assert.equal(normalizeFefoExpiryGraceDays(44), 30);
  assert.equal(normalizeFefoExpiryGraceDays('7'), 7);
});

test('getFefoExpiryGraceDays returns 2 when the column is missing and the stored value when present', async () => {
  assert.equal(await getFefoExpiryGraceDays(async () => {
    throw missingColumnError();
  }), 2);

  await assert.rejects(
    () => getFefoExpiryGraceDays(async () => {
      throw new Error('Database unreachable');
    }),
    /Database unreachable/
  );

  assert.equal(await getFefoExpiryGraceDays(async () => ({ fefoExpiryGraceDays: 7 })), 7);
  assert.equal(await getFefoExpiryGraceDays(async () => ({ fefoExpiryGraceDays: null })), 2);
});

test('saveFefoExpiryGraceDays explains a missing column', async () => {
  await assert.rejects(
    () =>
      saveFefoExpiryGraceDays('store-1', 4, async () => {
        throw missingColumnError();
      }),
    /FEFO expiration grace days needs the latest database update/
  );
});

test('admin settings patch accepts grace days when present and when omitted', async () => {
  const { adminSettingsPatchBodySchema } = await import('@/lib/security/schemas/settings');
  assert.equal(adminSettingsPatchBodySchema.safeParse(settingsBody()).success, true);
  const withGrace = adminSettingsPatchBodySchema.safeParse(settingsBody(4));
  assert.equal(withGrace.success, true);
  if (withGrace.success) assert.equal(withGrace.data.fefoExpiryGraceDays, 4);
  assert.equal(adminSettingsPatchBodySchema.safeParse(settingsBody(0)).success, true);
  assert.equal(adminSettingsPatchBodySchema.safeParse(settingsBody(30)).success, true);
  for (const value of [-1, 31, 2.5]) {
    assert.equal(adminSettingsPatchBodySchema.safeParse(settingsBody(value)).success, false, String(value));
  }
  assert.equal(Object.hasOwn(storeSettingSafeSelect, 'fefoExpiryGraceDays'), false);
});

test('PATCH /api/admin/settings lets only an admin change the FEFO grace window', { skip: !hasCiDb }, async (t) => {
  try {
    await prisma.$connect();
  } catch (error) {
    if (process.env.CI === 'true') throw error;
    t.skip('Database unreachable.');
    return;
  }

  const before = await prisma.storeSetting.findFirst({ orderBy: { updatedAt: 'desc' } });
  const base = before ?? {
    id: '',
    storeName: 'FreshLoop Independent Market',
    targetWastePct: 2.5,
    scrapBucketVolumeL: 20,
    estimatedWeightPerLiterKg: 0.65,
    defaultScrapCostPerKg: 3.5,
    defaultLaborRatePerHour: 17.6,
    pullSensitivityDays: 3,
    costGuardrailVariancePct: 20,
    priceChangeThresholdPct: 8,
    defaultParCases: 2,
    countReportEmail: null,
    fefoExpiryGraceDays: null,
  };
  const pull =
    base.pullSensitivityDays === 2 || base.pullSensitivityDays === 4 ? base.pullSensitivityDays : 3;
  const current = await getFefoExpiryGraceDays();
  const next = current >= 30 ? 0 : current + 1;
  const payload = {
    storeName: base.storeName,
    targetWastePct: base.targetWastePct,
    scrapBucketVolumeL: base.scrapBucketVolumeL,
    estimatedWeightPerLiterKg: base.estimatedWeightPerLiterKg,
    defaultScrapCostPerKg: base.defaultScrapCostPerKg,
    defaultLaborRatePerHour: base.defaultLaborRatePerHour,
    pullSensitivityDays: pull,
    costGuardrailVariancePct: base.costGuardrailVariancePct,
    priceChangeThresholdPct: base.priceChangeThresholdPct ?? 8,
    defaultParCases: base.defaultParCases,
  };

  const send = async (role: RoleName, grace?: number) => {
    setManagerStaffTestAuth(async () => user(role));
    const response = await PATCH(
      new NextRequest('http://localhost/api/admin/settings', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(grace === undefined ? payload : { ...payload, fefoExpiryGraceDays: grace }),
      })
    );
    const body = (await response.json()) as {
      success?: boolean;
      error?: string;
      settings?: { fefoExpiryGraceDays?: number };
    };
    return { response, body };
  };

  try {
    const denied = await send('STORE_MANAGER', next);
    assert.equal(denied.response.status, 403);
    assert.equal(denied.body.success, false);
    assert.match(denied.body.error ?? '', /Only an admin can change the FEFO expiration grace window/);
    assert.equal(await getFefoExpiryGraceDays(), current);

    const omitted = await send('STORE_MANAGER');
    assert.equal(omitted.response.status, 200, omitted.body.error);
    assert.equal(omitted.body.success, true);

    const unchanged = await send('STORE_MANAGER', current);
    assert.equal(unchanged.response.status, 200, unchanged.body.error);
    assert.equal(unchanged.body.success, true);
    assert.equal(await getFefoExpiryGraceDays(), current);

    const admin = await send('ADMIN', next);
    assert.equal(admin.response.status, 200, admin.body.error);
    assert.equal(admin.body.success, true);
    assert.equal(admin.body.settings?.fefoExpiryGraceDays, next);
    assert.equal(await getFefoExpiryGraceDays(), next);
  } finally {
    setManagerStaffTestAuth(null);
    if (before) {
      await prisma.storeSetting.update({
        where: { id: before.id },
        data: {
          storeName: before.storeName,
          targetWastePct: before.targetWastePct,
          scrapBucketVolumeL: before.scrapBucketVolumeL,
          estimatedWeightPerLiterKg: before.estimatedWeightPerLiterKg,
          defaultScrapCostPerKg: before.defaultScrapCostPerKg,
          defaultLaborRatePerHour: before.defaultLaborRatePerHour,
          pullSensitivityDays: before.pullSensitivityDays,
          costGuardrailVariancePct: before.costGuardrailVariancePct,
          priceChangeThresholdPct: before.priceChangeThresholdPct,
          defaultParCases: before.defaultParCases,
          countReportEmail: before.countReportEmail,
          fefoExpiryGraceDays: before.fefoExpiryGraceDays,
        },
      });
    } else {
      const created = await prisma.storeSetting.findFirst({ orderBy: { updatedAt: 'desc' } });
      if (created) await prisma.storeSetting.delete({ where: { id: created.id } });
    }
  }
});
