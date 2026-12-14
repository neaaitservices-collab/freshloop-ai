/** Thermal / deli label printing UI (APIs stay available when off). */
export function isLabelPrintingEnabled(): boolean {
  const raw = process.env.NEXT_PUBLIC_FEATURE_LABEL_PRINTING;
  return raw === 'true';
}