import assert from 'node:assert/strict';
import test from 'node:test';
import {
  getCountReportEmail,
  isMissingCountReportEmailColumn,
  saveCountReportEmail,
} from '@/lib/domains/stats/countReportEmail';
import { storeSettingSafeSelect } from '@/lib/domains/stats/storeSettingSelect';
import { normalizeCountReportEmailInput } from '@/lib/domains/stats/countReportEmailInput';

function settingsBody() {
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
  };
}

test('normalizeCountReportEmailInput accepts one mailbox', () => {
  assert.deepEqual(normalizeCountReportEmailInput('a@b.com'), { ok: true, value: 'a@b.com' });
  assert.deepEqual(normalizeCountReportEmailInput('  a@b.com  '), { ok: true, value: 'a@b.com' });
  assert.deepEqual(normalizeCountReportEmailInput(''), { ok: true, value: null });
  assert.deepEqual(normalizeCountReportEmailInput(null), { ok: true, value: null });
  assert.equal(normalizeCountReportEmailInput('a@b.com, c@d.com').ok, false);
  assert.equal(normalizeCountReportEmailInput('Name <a@b.com>').ok, false);
  assert.equal(normalizeCountReportEmailInput('nope').ok, false);
  assert.equal(normalizeCountReportEmailInput(`${'a'.repeat(315)}@example.com`).ok, false);
});

test('count report email column helpers', async () => {
  assert.equal(
    isMissingCountReportEmailColumn(
      new Error('The column count_report_email does not exist in the current database.')
    ),
    true
  );
  assert.equal(isMissingCountReportEmailColumn(new Error('Database unreachable')), false);

  const missing = await getCountReportEmail(async () => {
    throw new Error('The column count_report_email does not exist in the current database.');
  });
  assert.equal(missing, null);

  await assert.rejects(
    () =>
      getCountReportEmail(async () => {
        throw new Error('Database unreachable');
      }),
    /Database unreachable/
  );

  const value = await getCountReportEmail(async () => ({ countReportEmail: '  owner@store.test  ' }));
  assert.equal(value, 'owner@store.test');

  await saveCountReportEmail(
    'id-1',
    null,
    async () => {
      throw new Error('The column count_report_email does not exist in the current database.');
    }
  );

  await assert.rejects(
  () =>
      saveCountReportEmail(
        'id-1',
        'a@b.com',
        async () => {
          throw new Error('The column count_report_email does not exist in the current database.');
        }
      ),
    /latest database update/
  );
});

test('store setting safe select omits count report email', () => {
  assert.equal(Object.hasOwn(storeSettingSafeSelect, 'countReportEmail'), false);
});

test('admin settings patch accepts optional count report email', async () => {
  const { adminSettingsPatchBodySchema } = await import('@/lib/security/schemas/settings');
  const body = settingsBody();
  assert.equal(adminSettingsPatchBodySchema.safeParse(body).success, true);
  assert.equal(
    adminSettingsPatchBodySchema.safeParse({ ...body, countReportEmail: '' }).success,
    true
  );
  const withEmail = adminSettingsPatchBodySchema.safeParse({ ...body, countReportEmail: 'a@b.com' });
  assert.equal(withEmail.success, true);
  if (withEmail.success) assert.equal(withEmail.data.countReportEmail, 'a@b.com');
  assert.equal(
    adminSettingsPatchBodySchema.safeParse({ ...body, countReportEmail: 'a@b.com, c@d.com' }).success,
    false
  );
});