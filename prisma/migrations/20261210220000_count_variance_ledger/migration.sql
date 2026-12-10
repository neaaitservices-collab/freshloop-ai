-- Count approval ledger types and variance thresholds.

ALTER TYPE "TransactionType" ADD VALUE IF NOT EXISTS 'COUNT_LOSS';
ALTER TYPE "TransactionType" ADD VALUE IF NOT EXISTS 'COUNT_GAIN';

ALTER TYPE "InventoryLocation" ADD VALUE IF NOT EXISTS 'Unexplained_Loss';
ALTER TYPE "InventoryLocation" ADD VALUE IF NOT EXISTS 'Count_Gain';

ALTER TABLE "store_settings" ADD COLUMN "count_variance_threshold_pct" DOUBLE PRECISION NOT NULL DEFAULT 10;
ALTER TABLE "store_settings" ADD COLUMN "count_variance_threshold_cad" DOUBLE PRECISION NOT NULL DEFAULT 25;