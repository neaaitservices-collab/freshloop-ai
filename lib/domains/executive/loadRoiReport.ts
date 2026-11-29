import 'server-only';

import { requireAdminStaff } from '@/lib/auth/guardRoute';
import { loadRoiAggregates } from '@/lib/domains/executive/roiAggregate';
import { DEFAULT_FRESHLOOP_MONTHLY_COST_USD } from '@/lib/domains/executive/freshLoopMoney';
import { renderRoiView, type RoiView } from '@/lib/domains/executive/roiView';
import { roiPeriodRange, type RoiPeriodPreset } from '@/lib/domains/executive/roiPeriod';
import { findLatestStoreSetting } from '@/lib/domains/stats/storeSettingSelect';
import { scrapBucketInputsFromSettings } from '@/lib/domains/stats/scrapBucketEconomics';
import { PLATFORM_DEFAULTS } from '@/lib/domains/stats/platformSettingsDefaults';

export async function loadRoiReport(preset: RoiPeriodPreset, now = new Date()): Promise<RoiView> {
  await requireAdminStaff();
  const window = roiPeriodRange(preset, now);
  const setting = await findLatestStoreSetting();
  const pricing = scrapBucketInputsFromSettings({
    scrapBucketVolumeL: setting?.scrapBucketVolumeL ?? PLATFORM_DEFAULTS.scrapBucketVolumeL,
    estimatedWeightPerLiterKg:
      setting?.estimatedWeightPerLiterKg ?? PLATFORM_DEFAULTS.estimatedWeightPerLiterKg,
    defaultScrapCostPerKg: setting?.defaultScrapCostPerKg ?? PLATFORM_DEFAULTS.defaultScrapCostPerKg,
  });
  const figures = await loadRoiAggregates(window.prior, window.current, pricing);
  return renderRoiView({
    preset,
    current: window.current,
    prior: window.prior,
    monthlyCost: DEFAULT_FRESHLOOP_MONTHLY_COST_USD,
    wasteGoalPct: setting?.targetWastePct ?? 2.5,
    ...figures,
  });
}
