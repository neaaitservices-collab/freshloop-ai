import { prisma } from '@/lib/domains/inventory/ledger';
import { invalidateInventoryCaches } from '@/lib/domains/inventory/inventoryCache';
import { rememberLedgerRead } from '@/lib/domains/inventory/ledgerCache';
import { PLATFORM_DEFAULTS, type PlatformSettings } from '@/lib/domains/stats/platformSettingsDefaults';
import { invalidateStoreStats } from '@/lib/domains/stats/storeStats';
import {
  findLatestStoreSetting,
  storeSettingSafeSelect,
} from '@/lib/domains/stats/storeSettingSelect';
import {
  normalizePullSensitivityDays,
  storePullSensitivityDaysSchema,
} from '@/lib/domains/inventory/pullSensitivity';
import {
  getPriceChangeThresholdPct,
  isMissingPriceChangeColumn,
} from '@/lib/domains/suppliers/priceChangeThreshold';
import {
  decodeStoreSettingName,
  encodeStoreSettingName,
  parseFreshLoopMonthlyCost,
  resolveFreshLoopMonthlyCost,
} from '@/lib/domains/executive/freshLoopMoney';

export type { PlatformSettings } from '@/lib/domains/stats/platformSettingsDefaults';
export { PLATFORM_DEFAULTS } from '@/lib/domains/stats/platformSettingsDefaults';

function finite(value: unknown): number | null {
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export function parsePlatformSettings(body: unknown): { settings: PlatformSettings } | { error: string } {
  const source = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  const storeName = typeof source.storeName === 'string' ? source.storeName.trim() : '';
  const targetWastePct = finite(source.targetWastePct);
  const scrapBucketVolumeL = finite(source.scrapBucketVolumeL);
  const estimatedWeightPerLiterKg = finite(source.estimatedWeightPerLiterKg);
  const defaultScrapCostPerKg = finite(source.defaultScrapCostPerKg);
  const defaultLaborRatePerHour = finite(source.defaultLaborRatePerHour);
  const pullSensitivityDays = storePullSensitivityDaysSchema.safeParse(source.pullSensitivityDays);
  const costGuardrailVariancePct = finite(source.costGuardrailVariancePct);
  const priceChangeThresholdPct =
    source.priceChangeThresholdPct == null ? null : finite(source.priceChangeThresholdPct);
  const defaultParCases = finite(source.defaultParCases);
  let freshLoopMonthlyCostUsd = PLATFORM_DEFAULTS.freshLoopMonthlyCostUsd;
  if (Object.prototype.hasOwnProperty.call(source, 'freshLoopMonthlyCostUsd')) {
    const parsedCost = parseFreshLoopMonthlyCost(source.freshLoopMonthlyCostUsd);
    if (!parsedCost.ok) return { error: parsedCost.error };
    freshLoopMonthlyCostUsd = parsedCost.cost;
  }

  if (!storeName) return { error: 'Store name is required.' };
  if (targetWastePct === null || targetWastePct < 0 || targetWastePct > 100) {
    return { error: 'Waste target must be between 0 and 100.' };
  }
  if (scrapBucketVolumeL === null || scrapBucketVolumeL <= 0) {
    return { error: 'Scrap bucket size must be greater than 0.' };
  }
  if (estimatedWeightPerLiterKg === null || estimatedWeightPerLiterKg <= 0) {
    return { error: 'Trim density must be greater than 0.' };
  }
  if (defaultScrapCostPerKg === null || defaultScrapCostPerKg < 0) {
    return { error: 'Scrap cost cannot be negative.' };
  }
  if (defaultLaborRatePerHour === null || defaultLaborRatePerHour <= 0) {
    return { error: 'Labor rate must be greater than 0.' };
  }
  if (!pullSensitivityDays.success) {
    return { error: 'Pull window must be 2, 3, or 4 days.' };
  }
  if (costGuardrailVariancePct === null || costGuardrailVariancePct < 0 || costGuardrailVariancePct > 100) {
    return { error: 'Invoice alert must be between 0 and 100.' };
  }
  if (priceChangeThresholdPct === null || priceChangeThresholdPct < 0 || priceChangeThresholdPct > 100) {
    return { error: 'Price change alert must be between 0 and 100.' };
  }
  if (defaultParCases === null || defaultParCases < 0 || defaultParCases > 999) {
    return { error: 'Minimum stock must be between 0 and 999 cases.' };
  }

  return {
    settings: {
      storeName,
      targetWastePct,
      scrapBucketVolumeL,
      estimatedWeightPerLiterKg,
      defaultScrapCostPerKg,
      defaultLaborRatePerHour,
      pullSensitivityDays: pullSensitivityDays.data,
      costGuardrailVariancePct,
      priceChangeThresholdPct,
      defaultParCases: Math.round(defaultParCases),
      freshLoopMonthlyCostUsd,
    },
  };
}

const platformSettingsCache = new Map<
  string,
  { at: number; gen: number; value: Promise<PlatformSettings> }
>();
const PLATFORM_SETTINGS_CACHE_MS = 30_000;

async function loadPlatformSettings(): Promise<PlatformSettings> {
  const [row, priceChangeThresholdPct] = await Promise.all([
    findLatestStoreSetting(),
    getPriceChangeThresholdPct(),
  ]);
  if (!row) return { ...PLATFORM_DEFAULTS, priceChangeThresholdPct };
  const decoded = decodeStoreSettingName(row.storeName);
  return {
    storeName: decoded.storeName,
    targetWastePct: row.targetWastePct,
    scrapBucketVolumeL: row.scrapBucketVolumeL,
    estimatedWeightPerLiterKg: row.estimatedWeightPerLiterKg,
    defaultScrapCostPerKg: row.defaultScrapCostPerKg,
    defaultLaborRatePerHour: row.defaultLaborRatePerHour ?? 17.6,
    pullSensitivityDays: normalizePullSensitivityDays(row.pullSensitivityDays),
    costGuardrailVariancePct: row.costGuardrailVariancePct,
    priceChangeThresholdPct,
    defaultParCases: row.defaultParCases ?? PLATFORM_DEFAULTS.defaultParCases,
    freshLoopMonthlyCostUsd: resolveFreshLoopMonthlyCost(decoded.monthlyCost),
  };
}

export function getPlatformSettings(): Promise<PlatformSettings> {
  return rememberLedgerRead(
    platformSettingsCache,
    'platform-settings',
    PLATFORM_SETTINGS_CACHE_MS,
    loadPlatformSettings
  );
}

export async function savePlatformSettings(settings: PlatformSettings): Promise<PlatformSettings> {
  const existing = await findLatestStoreSetting();
  const previousDefaultParCases =
    existing?.defaultParCases ?? PLATFORM_DEFAULTS.defaultParCases;
  const nextDefaultParCases = Math.round(settings.defaultParCases);
  const data = {
    storeName: encodeStoreSettingName(settings.storeName, settings.freshLoopMonthlyCostUsd),
    targetWastePct: settings.targetWastePct,
    scrapBucketVolumeL: settings.scrapBucketVolumeL,
    estimatedWeightPerLiterKg: settings.estimatedWeightPerLiterKg,
    defaultScrapCostPerKg: settings.defaultScrapCostPerKg,
    defaultLaborRatePerHour: settings.defaultLaborRatePerHour,
    pullSensitivityDays: settings.pullSensitivityDays,
    costGuardrailVariancePct: settings.costGuardrailVariancePct,
    defaultParCases: nextDefaultParCases,
  };
  const withThreshold = {
    ...data,
    priceChangeThresholdPct: settings.priceChangeThresholdPct,
  };
  const write = (payload: typeof data | typeof withThreshold) =>
    existing
      ? prisma.storeSetting.update({
          where: { id: existing.id },
          data: payload,
          select: storeSettingSafeSelect,
        })
      : prisma.storeSetting.create({ data: payload, select: storeSettingSafeSelect });
  let saved;
  try {
    saved = await write(withThreshold);
  } catch (error) {
    if (!isMissingPriceChangeColumn(error)) throw error;
    saved = await write(data);
  }

  if (nextDefaultParCases !== previousDefaultParCases) {
    await prisma.product.updateMany({
      where: {
        isManufactured: false,
        parCases: previousDefaultParCases,
      },
      data: { parCases: nextDefaultParCases },
    });
  }

  invalidateInventoryCaches();
  invalidateStoreStats();
  const decodedSaved = decodeStoreSettingName(saved.storeName);
  return {
    storeName: decodedSaved.storeName,
    targetWastePct: saved.targetWastePct,
    scrapBucketVolumeL: saved.scrapBucketVolumeL,
    estimatedWeightPerLiterKg: saved.estimatedWeightPerLiterKg,
    defaultScrapCostPerKg: saved.defaultScrapCostPerKg,
    defaultLaborRatePerHour: saved.defaultLaborRatePerHour,
    pullSensitivityDays: saved.pullSensitivityDays,
    costGuardrailVariancePct: saved.costGuardrailVariancePct,
    priceChangeThresholdPct: await getPriceChangeThresholdPct(),
    defaultParCases: saved.defaultParCases,
    freshLoopMonthlyCostUsd: resolveFreshLoopMonthlyCost(decodedSaved.monthlyCost),
  };
}
