export const LABEL_SIZE_PRESETS = [
  'legacy',
  '2x1',
  '2.25x1.25',
  '3x2',
  '4x2',
  '4x3',
  'custom',
] as const;

export type LabelSizePreset = (typeof LABEL_SIZE_PRESETS)[number];

export const LABEL_LOGO_POSITIONS = ['left', 'center', 'right', 'none'] as const;
export type LabelLogoPosition = (typeof LABEL_LOGO_POSITIONS)[number];

export const LABEL_FONT_SCALES = ['sm', 'md', 'lg'] as const;
export type LabelFontScale = (typeof LABEL_FONT_SCALES)[number];

export const LABEL_TEXT_ALIGNS = ['left', 'center', 'right'] as const;
export type LabelTextAlign = (typeof LABEL_TEXT_ALIGNS)[number];

/** Per-store deli tag layout. Defaults reproduce the pre–Sprint 3 thermal label. */
export type StoreLabelSettings = {
  logoPath: string | null;
  sizePreset: LabelSizePreset;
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
  logoPosition: LabelLogoPosition;
  fontScale: LabelFontScale;
  textAlign: LabelTextAlign;
};

export type StoreLabelSettingsResponse = StoreLabelSettings & {
  logoSignedUrl: string | null;
};

export const DEFAULT_STORE_LABEL_SETTINGS: StoreLabelSettings = {
  logoPath: null,
  sizePreset: 'legacy',
  customWidthMm: null,
  customHeightMm: null,
  showName: true,
  showPrice: true,
  showUnitPrice: false,
  showIngredients: true,
  showAllergens: true,
  showMadeOn: true,
  showBestBefore: false,
  showBatch: false,
  showBarcode: true,
  logoPosition: 'none',
  fontScale: 'md',
  textAlign: 'center',
};