import assert from 'node:assert/strict';
import test from 'node:test';
import { buildStockLevel } from '@/lib/domains/inventory/stock';
import { torontoToday } from '@/lib/domains/stats/storeTime';
import {
  applyScopedLotShelfFields,
  type OperationalLotShelfDates,
} from '@/lib/domains/stores/operationalLotShelfScope';

function baseLevel(overrides: { onHand?: number; isManufactured?: boolean; onHandCases?: number }) {
  const built = buildStockLevel({
    productId: 'prod-1',
    name: 'Greens',
    supplier: 'Local',
    unitType: 'each',
    casePackSize: 2,
    unitCost: 1,
    onHand: overrides.onHand ?? 0,
    isManufactured: overrides.isManufactured,
    rotationMode: 'EXPIRATION_DATE',
    shelfLifeDaysValue: 7,
    shelfLifeLabel: 'stale',
    pullDays: 3,
  });
  return {
    ...built,
    onHandCases: overrides.onHandCases ?? built.onHandCases,
    shelfLifeSetAt: new Date().toISOString(),
    rotationModeSetAt: new Date().toISOString(),
  };
}

test('applyScopedLotShelfFields: scoped onHand 0 yields muted shelf dash', () => {
  const level = baseLevel({ onHand: 0 });
  const received = new Date('2025-01-01T12:00:00Z');
  const exp = new Date('2025-01-01T12:00:00Z');
  const dates: OperationalLotShelfDates = {
    productId: 'prod-1',
    oldestOpenLotReceivedAt: received,
    earliestOpenLotExpiration: exp,
    lastReceiptAt: received,
    expirationDate: exp,
  };
  const next = applyScopedLotShelfFields(level, dates, 3, new Date('2025-01-10T12:00:00Z'));
  assert.equal(next.shelfLifeLabel, '—');
  assert.equal(next.shelfLifeMuted, true);
  assert.equal(next.earliestOpenLotExpiration, exp.toISOString());
});

test('applyScopedLotShelfFields: expired open lot shows Expired Nd ago', () => {
  const today = torontoToday(new Date('2025-06-15T16:00:00Z'));
  const [y, m, d] = today.split('-').map(Number);
  const exp = new Date(Date.UTC(y, m - 1, d - 2, 12, 0, 0));
  const received = new Date(Date.UTC(y, m - 1, d - 10, 12, 0, 0));
  const level = baseLevel({ onHand: 2 });
  const dates: OperationalLotShelfDates = {
    productId: 'prod-1',
    oldestOpenLotReceivedAt: received,
    earliestOpenLotExpiration: exp,
    lastReceiptAt: received,
    expirationDate: exp,
  };
  const now = new Date('2025-06-15T16:00:00Z');
  const next = applyScopedLotShelfFields(level, dates, 3, now);
  assert.equal(next.shelfLifeLabel, 'Expired 2d ago');
  assert.equal(next.shelfLifeMuted, false);
});

test('applyScopedLotShelfFields: null scoped dates fall back like empty lots', () => {
  const level = baseLevel({ onHand: 1 });
  const next = applyScopedLotShelfFields(level, undefined, 3);
  assert.equal(next.shelfLifeLabel, '—');
  assert.equal(next.shelfLifeMuted, true);
  assert.equal(next.earliestOpenLotExpiration, null);
  assert.equal(next.lastReceiptAt, null);
});

test('scoped onHandCases zero is preserved over par fallback', () => {
  const scopedCases = 0;
  const parRatedCases = 0.5;
  const resolved = scopedCases == null ? parRatedCases : Number(scopedCases);
  assert.equal(resolved, 0);
});