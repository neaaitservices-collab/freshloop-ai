import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { NextRequest } from 'next/server';
import { GET, PATCH } from '@/app/api/admin/settings/labels/route';
import { setAdminStaffTestAuth } from '@/lib/auth/adminStaffTestAuth';
import { setOperationalStaffTestAuth } from '@/lib/auth/operationalStaffTestAuth';
import type { AuthSessionUser } from '@/lib/auth/staffSnapshot';
import { ROLES, type RoleName } from '@/lib/utils/roles';
import { DEFAULT_STORE_LABEL_SETTINGS } from '@/lib/domains/labels/labelSettingsTypes';
import { prisma } from '@/lib/db/prisma';
import { acquireCycleCountSettingsLock } from '@/lib/testing/cycleCountSettingsLock';
import { canRunDbIntegrationTests, isFreshloopCiTestDatabase } from '@/lib/testing/databaseTestGuard';
import { invalidateLabelSettingsCache } from '@/lib/domains/labels/labelSettings';

function user(role: RoleName): AuthSessionUser {
  return {
    id: `label-settings-${role}`,
    name: role,
    email: `${role.toLowerCase()}@example.com`,
    role,
    position: 'Staff',
    hourlyRate: null,
  };
}

const patchBody = {
  sizePreset: DEFAULT_STORE_LABEL_SETTINGS.sizePreset,
  customWidthMm: null,
  customHeightMm: null,
  showName: DEFAULT_STORE_LABEL_SETTINGS.showName,
  showPrice: DEFAULT_STORE_LABEL_SETTINGS.showPrice,
  showUnitPrice: DEFAULT_STORE_LABEL_SETTINGS.showUnitPrice,
  showIngredients: DEFAULT_STORE_LABEL_SETTINGS.showIngredients,
  showAllergens: DEFAULT_STORE_LABEL_SETTINGS.showAllergens,
  showMadeOn: DEFAULT_STORE_LABEL_SETTINGS.showMadeOn,
  showBestBefore: DEFAULT_STORE_LABEL_SETTINGS.showBestBefore,
  showBatch: DEFAULT_STORE_LABEL_SETTINGS.showBatch,
  showBarcode: DEFAULT_STORE_LABEL_SETTINGS.showBarcode,
  logoPosition: DEFAULT_STORE_LABEL_SETTINGS.logoPosition,
  fontScale: DEFAULT_STORE_LABEL_SETTINGS.fontScale,
  textAlign: DEFAULT_STORE_LABEL_SETTINGS.textAlign,
};

test('label settings GET is operational; PATCH is owner-only', async (t) => {
  const source = fs.readFileSync('app/api/admin/settings/labels/route.ts', 'utf8');
  assert.match(source, /requireOperationalStaff\(\)/);
  assert.match(source, /requireAdminStaff\(\)/);

  let storeId: string | null = null;
  let settingId: string | null = null;
  let releaseCycleLock: (() => Promise<void>) | null = null;
  if (canRunDbIntegrationTests()) {
    if (isFreshloopCiTestDatabase(process.env.DATABASE_URL)) {
      releaseCycleLock = await acquireCycleCountSettingsLock();
    }
    const stamp = `label-http-${Date.now()}`;
    const store = await prisma.store.create({
      data: { slug: stamp, name: 'Label HTTP test store' },
    });
    const setting = await prisma.storeSetting.create({
      data: { storeName: 'Label HTTP setting', storeId: store.id },
    });
    storeId = store.id;
    settingId = setting.id;
    invalidateLabelSettingsCache();
    t.after(async () => {
      if (releaseCycleLock) {
        await releaseCycleLock();
      }
      if (storeId) {
        await prisma.labelSetting.deleteMany({ where: { storeId } });
      }
      if (settingId) {
        await prisma.storeSetting.delete({ where: { id: settingId } });
      }
      if (storeId) {
        await prisma.store.delete({ where: { id: storeId } });
      }
      invalidateLabelSettingsCache();
    });
  }

  try {
    for (const role of ROLES) {
      setOperationalStaffTestAuth(async () => user(role));
      const listed = await GET();
      assert.equal(listed.status, 200, `GET ${role}`);

      setAdminStaffTestAuth(async () => user(role));
      const saved = await PATCH(
        new NextRequest('http://localhost/api/admin/settings/labels', {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(patchBody),
        })
      );
      if (role === 'ADMIN') {
        assert.equal(saved.status, storeId ? 200 : 400, `PATCH ${role}`);
      } else {
        assert.equal(saved.status, 403, `PATCH ${role}`);
      }
    }
  } finally {
    setOperationalStaffTestAuth(null);
    setAdminStaffTestAuth(null);
  }
});