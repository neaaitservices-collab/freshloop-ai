import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { resolveLaborRate, resolveLaborRatePerHour } from '@/lib/domains/manufacturing/resolveLaborRate';

describe('resolveLaborRatePerHour', () => {
  it('uses the recipe rate when the posting staff rate differs', () => {
    assert.equal(
      resolveLaborRatePerHour({
        staffHourlyRate: 22,
        recipeLaborRate: 17.6,
        storeDefaultLaborRate: 18,
      }),
      17.6
    );
  });

  it('falls back to the staff rate only when the recipe has no rate', () => {
    assert.equal(
      resolveLaborRatePerHour({
        staffHourlyRate: 22,
        recipeLaborRate: null,
        storeDefaultLaborRate: 18,
      }),
      22
    );
    assert.equal(
      resolveLaborRatePerHour({
        staffHourlyRate: 22,
        recipeLaborRate: 0,
        storeDefaultLaborRate: 18,
      }),
      22
    );
    const staff = resolveLaborRate({
      staffHourlyRate: 22,
      recipeLaborRate: null,
      storeDefaultLaborRate: 18,
    });
    assert.equal(staff.ratePerHour, 22);
    assert.equal(staff.isDefault, false);
  });

  it('falls back to recipe then store', () => {
    assert.equal(
      resolveLaborRatePerHour({
        staffHourlyRate: null,
        recipeLaborRate: 17.6,
        storeDefaultLaborRate: 18,
      }),
      17.6
    );
  });

  it('marks the store rate and the $17.60 stand-in as defaults', () => {
    const store = resolveLaborRate({
      staffHourlyRate: null,
      recipeLaborRate: null,
      storeDefaultLaborRate: 18,
    });
    assert.equal(store.ratePerHour, 18);
    assert.equal(store.isDefault, true);

    const fallback = resolveLaborRate({
      staffHourlyRate: null,
      recipeLaborRate: null,
      storeDefaultLaborRate: null,
    });
    assert.equal(fallback.ratePerHour, 17.6);
    assert.equal(fallback.isDefault, true);
    assert.equal(
      resolveLaborRate({ staffHourlyRate: 19.25, recipeLaborRate: 17.6, storeDefaultLaborRate: 18 })
        .isDefault,
      false
    );
    assert.equal(
      resolveLaborRate({ staffHourlyRate: null, recipeLaborRate: 17.6, storeDefaultLaborRate: 18 })
        .isDefault,
      false
    );
  });
});
