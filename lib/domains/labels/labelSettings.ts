import { prisma } from '@/lib/db/prisma';
import { resolveInventoryStoreId } from '@/lib/domains/manufacturing/prepIngredientOptions';
import { getOperationalStoreForRequest } from '@/lib/domains/stores/operationalStoreScope';
import {
  DEFAULT_STORE_LABEL_SETTINGS,
  type StoreLabelSettings,
  type StoreLabelSettingsResponse,
} from '@/lib/domains/labels/labelSettingsTypes';
import { mapLabelSettingRow } from '@/lib/domains/labels/parseLabelSettings';
import { logServerError } from '@/lib/domains/ai/apiError';
import { createStoreLogoSignedUrl } from '@/lib/domains/labels/storeLogoStorage';

const LABEL_SETTINGS_CACHE_MS = 15_000;
let cached: { at: number; storeId: string; value: Promise<StoreLabelSettings> } | null = null;

export function invalidateLabelSettingsCache(): void {
  cached = null;
}

async function resolveLabelStoreId(): Promise<string | null> {
  const scope = await getOperationalStoreForRequest();
  if (!scope.multiStore) {
    return resolveInventoryStoreId();
  }
  return scope.storeId || null;
}

async function loadForStore(storeId: string): Promise<StoreLabelSettings> {
  const row = await prisma.labelSetting.findUnique({ where: { storeId } });
  if (!row) return { ...DEFAULT_STORE_LABEL_SETTINGS };
  return mapLabelSettingRow(row);
}

async function withSignedLogo(settings: StoreLabelSettings): Promise<StoreLabelSettingsResponse> {
  if (!settings.logoPath) {
    return { ...settings, logoSignedUrl: null };
  }
  try {
    const logoSignedUrl = await createStoreLogoSignedUrl(settings.logoPath);
    return { ...settings, logoSignedUrl };
  } catch (error) {
    logServerError('label-settings.signed-logo-url', error, { logoPath: settings.logoPath });
    return { ...settings, logoSignedUrl: null };
  }
}

export async function getStoreLabelSettingsForClient(): Promise<StoreLabelSettingsResponse | null> {
  const settings = await getStoreLabelSettings();
  if (!settings) return null;
  return withSignedLogo(settings);
}

export async function getStoreLabelSettings(): Promise<StoreLabelSettings | null> {
  const storeId = await resolveLabelStoreId();
  if (!storeId) return null;

  const now = Date.now();
  if (cached && cached.storeId === storeId && now - cached.at < LABEL_SETTINGS_CACHE_MS) {
    return cached.value;
  }
  const value = loadForStore(storeId);
  cached = { at: now, storeId, value };
  return value;
}

export async function saveStoreLabelSettings(
  patch: StoreLabelSettings
): Promise<StoreLabelSettingsResponse | null> {
  const storeId = await resolveLabelStoreId();
  if (!storeId) return null;

  const existing = await prisma.labelSetting.findUnique({
    where: { storeId },
    select: { logoPath: true },
  });

  const data = {
    sizePreset: patch.sizePreset,
    customWidthMm: patch.customWidthMm,
    customHeightMm: patch.customHeightMm,
    showName: patch.showName,
    showPrice: patch.showPrice,
    showUnitPrice: patch.showUnitPrice,
    showIngredients: patch.showIngredients,
    showAllergens: patch.showAllergens,
    showMadeOn: patch.showMadeOn,
    showBestBefore: patch.showBestBefore,
    showBatch: patch.showBatch,
    showBarcode: patch.showBarcode,
    logoPosition: patch.logoPosition,
    fontScale: patch.fontScale,
    textAlign: patch.textAlign,
    logoPath: existing?.logoPath ?? patch.logoPath,
  };

  await prisma.labelSetting.upsert({
    where: { storeId },
    create: { storeId, ...data },
    update: data,
  });
  invalidateLabelSettingsCache();
  return withSignedLogo(await loadForStore(storeId));
}

export async function updateStoreLogoPath(
  logoPath: string | null
): Promise<StoreLabelSettingsResponse | null> {
  const storeId = await resolveLabelStoreId();
  if (!storeId) return null;

  await prisma.labelSetting.upsert({
    where: { storeId },
    create: { storeId, logoPath },
    update: { logoPath },
  });
  invalidateLabelSettingsCache();
  return withSignedLogo(await loadForStore(storeId));
}