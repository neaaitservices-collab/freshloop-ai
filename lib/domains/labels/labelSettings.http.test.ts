import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { NextRequest } from 'next/server';
import { GET, PATCH } from '@/app/api/admin/settings/labels/route';
import { setManagerStaffTestAuth } from '@/lib/auth/managerStaffTestAuth';
import { setReceivingStaffTestAuth } from '@/lib/auth/receivingStaffTestAuth';
import type { AuthSessionUser } from '@/lib/auth/staffSnapshot';
import { ROLES, type RoleName } from '@/lib/utils/roles';
import { DEFAULT_STORE_LABEL_SETTINGS } from '@/lib/domains/labels/labelSettingsTypes';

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

test('label settings GET is operational; PATCH is manager-only', async () => {
  const source = fs.readFileSync('app/api/admin/settings/labels/route.ts', 'utf8');
  assert.match(source, /requireOperationalStaff\(\)/);
  assert.match(source, /requireManagerStaff\(\)/);

  for (const role of ROLES) {
    setReceivingStaffTestAuth(async () => user(role));
    const listed = await GET();
    const refusedOps = role === 'FLOOR_STAFF' || role === 'DELI_CHEF';
    assert.equal(listed.status, refusedOps ? 403 : 200, `GET ${role}`);

    setManagerStaffTestAuth(async () => user(role));
    const saved = await PATCH(
      new NextRequest('http://localhost/api/admin/settings/labels', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(patchBody),
      })
    );
    const manager = role === 'ADMIN' || role === 'STORE_MANAGER';
    assert.equal(saved.status, manager ? 200 : 403, `PATCH ${role}`);
  }
});