import { isLabelPrintingEnabled } from '@/lib/config/featureFlags';

/** Thermal/deli label printing on the production floor. */
export const PRODUCTION_DELI_LABEL_PRINT_ENABLED = isLabelPrintingEnabled();
