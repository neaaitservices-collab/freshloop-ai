import { prisma } from '@/lib/domains/inventory/ledger';
import { invalidateInventoryCaches } from '@/lib/domains/inventory/inventoryCache';
import { rememberLedgerRead, type LedgerReadOptions } from '@/lib/domains/inventory/ledgerCache';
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
import { getCountReportEmail, saveCountReportEmail } from '@/lib/domains/stats/countReportEmail';
import { getFefoExpiryGraceDays, saveFefoExpiryGraceDays } from '@/lib/domains/stats/fefoExpiryGraceDays';
import { applyAdminSettingsStoreIdentity } from '@/lib/domains/stats/adminSettingsStoreIdentity';
import { getOperationalStoreForRequest } from '@/lib/domains/stores/operationalStoreScope';
import {
  getOperationalStoreSettings,
  upsertStoreSettingForStore,
  type StoreSettingFull,
} from '@/lib/domains/stores/storeSettingsForStore';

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
    },
  };
}

const platformSettingsCache = new Map<
  string,
  { at: number; gen: number; value: Promise<PlatformSettings> }
>();
const PLATFORM_SETTINGS_CACHE_MS = 30_000;

async function loadPlatformSettings(): Promise<PlatformSettings> {
  const scope = await getOperationalStoreForRequest();
  const settingsRow =
    scope.multiStore && !scope.isDefaultStore
      ? getOperationalStoreSettings(scope)
      : findLatestStoreSetting();
  const [row, priceChangeThresholdPct, countReportEmail, fefoExpiryGraceDays] = await Promise.all([
    settingsRow,
    getPriceChangeThresholdPct(),
    getCountReportEmail(undefined, scope),
    getFefoExpiryGraceDays(undefined, scope),
  ]);
  const identityRow: { storeId: string | null; storeName: string } | null =
    scope.multiStore && !scope.isDefaultStore
      ? ((row as StoreSettingFull | null) ?? null)
      : row
        ? { storeId: null, storeName: row.storeName }
        : null;
  const identity = await applyAdminSettingsStoreIdentity(scope, identityRow, countReportEmail);
  if (!row) {
    return {
      ...PLATFORM_DEFAULTS,
      storeName: identity.storeName,
      priceChangeThresholdPct,
      countReportEmail: identity.countReportEmail,
      fefoExpiryGraceDays,
    };
  }
  return {
    storeName: identity.storeName,
    targetWastePct: row.targetWastePct,
    scrapBucketVolumeL: row.scrapBucketVolumeL,
    estimatedWeightPerLiterKg: row.estimatedWeightPerLiterKg,
    defaultScrapCostPerKg: row.defaultScrapCostPerKg,
    defaultLaborRatePerHour: row.defaultLaborRatePerHour ?? 17.6,
    pullSensitivityDays: normalizePullSensitivityDays(row.pullSensitivityDays),
    costGuardrailVariancePct: row.costGuardrailVariancePct,
    priceChangeThresholdPct,
    defaultParCases: row.defaultParCases ?? PLATFORM_DEFAULTS.defaultParCases,
    countReportEmail: identity.countReportEmail,
    fefoExpiryGraceDays,
  };
}

export async function getPlatformSettings(options?: LedgerReadOptions): Promise<PlatformSettings> {
  const scope = await getOperationalStoreForRequest();
  const cacheKey = scope.multiStore ? `platform-settings:${scope.storeId}` : 'platform-settings';
  return rememberLedgerRead(
    platformSettingsCache,
    cacheKey,
    PLATFORM_SETTINGS_CACHE_MS,
    loadPlatformSettings,
    options
  );
}

export async function savePlatformSettings(settings: PlatformSettings): Promise<PlatformSettings> {
  const scope = await getOperationalStoreForRequest();
  const existing =
    scope.multiStore && !scope.isDefaultStore
      ? await getOperationalStoreSettings(scope)
      : await findLatestStoreSetting();
  const previousDefaultParCases =
    existing?.defaultParCases ?? PLATFORM_DEFAULTS.defaultParCases;
  const nextDefaultParCases = Math.round(settings.defaultParCases);
  const data = {
    storeName: settings.storeName,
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
  let saved;
  if (scope.multiStore && !scope.isDefaultStore) {
    try {
      saved = await upsertStoreSettingForStore(scope.storeId, withThreshold, scope);
    } catch (error) {
      if (!isMissingPriceChangeColumn(error)) throw error;
      saved = await upsertStoreSettingForStore(scope.storeId, data, scope);
    }
  } else {
    const write = (payload: typeof data | typeof withThreshold) =>
      existing
        ? prisma.storeSetting.update({
            where: { id: existing.id },
            data: payload,
            select: storeSettingSafeSelect,
          })
        : prisma.storeSetting.create({ data: payload, select: storeSettingSafeSelect });
    try {
      saved = await write(withThreshold);
    } catch (error) {
      if (!isMissingPriceChangeColumn(error)) throw error;
      saved = await write(data);
    }
  }

  const mayRewriteParCases = !scope.multiStore || scope.isDefaultStore;
  if (mayRewriteParCases && nextDefaultParCases !== previousDefaultParCases) {
    await prisma.product.updateMany({
      where: {
        isManufactured: false,
        parCases: previousDefaultParCases,
      },
      data: { parCases: nextDefaultParCases },
    });
  }

  if (settings.countReportEmail !== undefined) {
    await saveCountReportEmail(saved.id, settings.countReportEmail);
  }

  if (settings.fefoExpiryGraceDays !== undefined) {
    await saveFefoExpiryGraceDays(saved.id, settings.fefoExpiryGraceDays);
  }

  invalidateInventoryCaches();
  invalidateStoreStats();
  return {
    storeName: saved.storeName,
    targetWastePct: saved.targetWastePct,
    scrapBucketVolumeL: saved.scrapBucketVolumeL,
    estimatedWeightPerLiterKg: saved.estimatedWeightPerLiterKg,
    defaultScrapCostPerKg: saved.defaultScrapCostPerKg,
    defaultLaborRatePerHour: saved.defaultLaborRatePerHour,
    pullSensitivityDays: saved.pullSensitivityDays,
    costGuardrailVariancePct: saved.costGuardrailVariancePct,
    priceChangeThresholdPct: await getPriceChangeThresholdPct(),
    defaultParCases: saved.defaultParCases,
    countReportEmail: await getCountReportEmail(undefined, scope),
    fefoExpiryGraceDays: await getFefoExpiryGraceDays(undefined, scope),
  };
}
