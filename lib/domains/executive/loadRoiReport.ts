import 'server-only';

import { requireAdminStaff } from '@/lib/auth/guardRoute';
import { loadRoiAggregates } from '@/lib/domains/executive/roiAggregate';
import { laborDollarsForPeriod, mondaysFallingInPeriod } from '@/lib/domains/executive/laborHours';
import { renderRoiView, type RoiView } from '@/lib/domains/executive/roiView';
import { roiPeriodRange, type RoiPeriodPreset } from '@/lib/domains/executive/roiPeriod';
import { loadLaborWeeksForPeriod, resolveStoreIdForLabor } from '@/lib/domains/executive/storeLaborWeeks';
import { readFreshloopMonthlyCostCents, readFreshloopMonthlyCostUsd } from '@/lib/domains/stats/freshloopCostSetting';
import { findLatestStoreSetting } from '@/lib/domains/stats/storeSettingSelect';
import { scrapBucketInputsFromSettings } from '@/lib/domains/stats/scrapBucketEconomics';
import { PLATFORM_DEFAULTS } from '@/lib/domains/stats/platformSettingsDefaults';

export async function loadRoiReport(preset: RoiPeriodPreset, now = new Date()): Promise<RoiView> {
  await requireAdminStaff();
  const window = roiPeriodRange(preset, now);
  const [setting, monthlyCostCents, monthlyCost, storeId] = await Promise.all([
    findLatestStoreSetting(),
    readFreshloopMonthlyCostCents(),
    readFreshloopMonthlyCostUsd(),
    resolveStoreIdForLabor().catch(() => null),
  ]);
  const pricing = scrapBucketInputsFromSettings({
    scrapBucketVolumeL: setting?.scrapBucketVolumeL ?? PLATFORM_DEFAULTS.scrapBucketVolumeL,
    estimatedWeightPerLiterKg:
      setting?.estimatedWeightPerLiterKg ?? PLATFORM_DEFAULTS.estimatedWeightPerLiterKg,
    defaultScrapCostPerKg: setting?.defaultScrapCostPerKg ?? PLATFORM_DEFAULTS.defaultScrapCostPerKg,
  });
  const [figures, laborEntries] = await Promise.all([
    loadRoiAggregates(window.prior, window.current, pricing),
    storeId
      ? loadLaborWeeksForPeriod(storeId, window.current.from, window.current.to)
      : Promise.resolve(new Map()),
  ]);
  const laborWeeks = mondaysFallingInPeriod(window.current.from, window.current.to);
  const laborPeriod = laborDollarsForPeriod(laborWeeks, laborEntries);
  return renderRoiView({
    preset,
    current: window.current,
    prior: window.prior,
    monthlyCost,
    monthlyCostCents,
    wasteGoalPct: setting?.targetWastePct ?? 2.5,
    laborPeriod,
    ...figures,
  });
}
