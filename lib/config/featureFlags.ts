/** Thermal / deli label printing UI (APIs stay available when off). */
export function isLabelPrintingEnabled(): boolean {
  const raw = process.env.NEXT_PUBLIC_FEATURE_LABEL_PRINTING;
  return raw === 'true';
}

/** Multi-store UI and cookie-driven store switching (Pilot #2). Server-only env. */
export function isMultiStoreFeatureEnabled(): boolean {
  return process.env.FEATURE_MULTI_STORE === 'true';
}