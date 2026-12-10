import type { LabelSizePreset, StoreLabelSettings } from '@/lib/domains/labels/labelSettingsTypes';

const PRESET_MM: Record<Exclude<LabelSizePreset, 'custom' | 'legacy'>, { widthMm: number; heightMm: number }> = {
  '2x1': { widthMm: 50.8, heightMm: 25.4 },
  '2.25x1.25': { widthMm: 57.15, heightMm: 31.75 },
  '3x2': { widthMm: 76.2, heightMm: 50.8 },
  '4x2': { widthMm: 101.6, heightMm: 50.8 },
  '4x3': { widthMm: 101.6, heightMm: 76.2 },
};

export function isLegacyLabelPreset(
  settings: Pick<StoreLabelSettings, 'sizePreset'>
): boolean {
  return settings.sizePreset === 'legacy';
}

export function labelDimensionsMm(settings: Pick<
  StoreLabelSettings,
  'sizePreset' | 'customWidthMm' | 'customHeightMm'
>): { widthMm: number; heightMm: number } | null {
  if (settings.sizePreset === 'legacy') return null;
  if (settings.sizePreset === 'custom') {
    const widthMm = settings.customWidthMm ?? PRESET_MM['3x2'].widthMm;
    const heightMm = settings.customHeightMm ?? PRESET_MM['3x2'].heightMm;
    return { widthMm, heightMm };
  }
  return PRESET_MM[settings.sizePreset];
}

/** CSS @page size declaration for browser print. */
export function labelPageSizeCss(settings: Pick<
  StoreLabelSettings,
  'sizePreset' | 'customWidthMm' | 'customHeightMm'
>): string | null {
  const dims = labelDimensionsMm(settings);
  if (!dims) return null;
  return `${dims.widthMm}mm ${dims.heightMm}mm`;
}