import {
  DEFAULT_STORE_LABEL_SETTINGS,
  LABEL_FONT_SCALES,
  LABEL_LOGO_POSITIONS,
  LABEL_SIZE_PRESETS,
  LABEL_TEXT_ALIGNS,
  type StoreLabelSettings,
} from '@/lib/domains/labels/labelSettingsTypes';

function isOneOf<T extends string>(values: readonly T[], value: unknown): value is T {
  return typeof value === 'string' && (values as readonly string[]).includes(value);
}

function bool(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function optionalPositiveMm(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 500) return null;
  return parsed;
}

export function parseLabelSettingsPatch(body: unknown):
  | { settings: StoreLabelSettings }
  | { error: string } {
  const source = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  if ('logoPath' in source) {
    return { error: 'Logo is uploaded separately.' };
  }

  const sizePreset = isOneOf(LABEL_SIZE_PRESETS, source.sizePreset)
    ? source.sizePreset
    : DEFAULT_STORE_LABEL_SETTINGS.sizePreset;
  const customWidthMm = optionalPositiveMm(source.customWidthMm);
  const customHeightMm = optionalPositiveMm(source.customHeightMm);

  if (sizePreset === 'custom') {
    if (customWidthMm === null || customHeightMm === null) {
      return { error: 'Custom label size needs width and height in millimetres.' };
    }
  }

  const logoPosition = isOneOf(LABEL_LOGO_POSITIONS, source.logoPosition)
    ? source.logoPosition
  : DEFAULT_STORE_LABEL_SETTINGS.logoPosition;
  const fontScale = isOneOf(LABEL_FONT_SCALES, source.fontScale)
    ? source.fontScale
    : DEFAULT_STORE_LABEL_SETTINGS.fontScale;
  const textAlign = isOneOf(LABEL_TEXT_ALIGNS, source.textAlign)
    ? source.textAlign
    : DEFAULT_STORE_LABEL_SETTINGS.textAlign;

  return {
    settings: {
      logoPath: null,
      sizePreset,
      customWidthMm: sizePreset === 'custom' ? customWidthMm : null,
      customHeightMm: sizePreset === 'custom' ? customHeightMm : null,
      showName: bool(source.showName, DEFAULT_STORE_LABEL_SETTINGS.showName),
      showPrice: bool(source.showPrice, DEFAULT_STORE_LABEL_SETTINGS.showPrice),
      showUnitPrice: bool(source.showUnitPrice, DEFAULT_STORE_LABEL_SETTINGS.showUnitPrice),
      showIngredients: bool(source.showIngredients, DEFAULT_STORE_LABEL_SETTINGS.showIngredients),
      showAllergens: bool(source.showAllergens, DEFAULT_STORE_LABEL_SETTINGS.showAllergens),
      showMadeOn: bool(source.showMadeOn, DEFAULT_STORE_LABEL_SETTINGS.showMadeOn),
      showBestBefore: bool(source.showBestBefore, DEFAULT_STORE_LABEL_SETTINGS.showBestBefore),
      showBatch: bool(source.showBatch, DEFAULT_STORE_LABEL_SETTINGS.showBatch),
      showBarcode: bool(source.showBarcode, DEFAULT_STORE_LABEL_SETTINGS.showBarcode),
      logoPosition,
      fontScale,
      textAlign,
    },
  };
}

export function mapLabelSettingRow(row: {
  logoPath: string | null;
  sizePreset: string;
  customWidthMm: number | null;
  customHeightMm: number | null;
  showName: boolean;
  showPrice: boolean;
  showUnitPrice: boolean;
  showIngredients: boolean;
  showAllergens: boolean;
  showMadeOn: boolean;
  showBestBefore: boolean;
  showBatch: boolean;
  showBarcode: boolean;
  logoPosition: string;
  fontScale: string;
  textAlign: string;
}): StoreLabelSettings {
  const sizePreset = isOneOf(LABEL_SIZE_PRESETS, row.sizePreset)
    ? row.sizePreset
    : DEFAULT_STORE_LABEL_SETTINGS.sizePreset;
  return {
    logoPath: row.logoPath,
    sizePreset,
    customWidthMm: row.customWidthMm,
    customHeightMm: row.customHeightMm,
    showName: row.showName,
    showPrice: row.showPrice,
    showUnitPrice: row.showUnitPrice,
    showIngredients: row.showIngredients,
    showAllergens: row.showAllergens,
    showMadeOn: row.showMadeOn,
    showBestBefore: row.showBestBefore,
    showBatch: row.showBatch,
    showBarcode: row.showBarcode,
    logoPosition: isOneOf(LABEL_LOGO_POSITIONS, row.logoPosition)
      ? row.logoPosition
      : DEFAULT_STORE_LABEL_SETTINGS.logoPosition,
    fontScale: isOneOf(LABEL_FONT_SCALES, row.fontScale)
      ? row.fontScale
      : DEFAULT_STORE_LABEL_SETTINGS.fontScale,
    textAlign: isOneOf(LABEL_TEXT_ALIGNS, row.textAlign)
      ? row.textAlign
      : DEFAULT_STORE_LABEL_SETTINGS.textAlign,
  };
}