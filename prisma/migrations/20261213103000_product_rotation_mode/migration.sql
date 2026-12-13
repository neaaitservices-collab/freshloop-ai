-- Per-SKU lot rotation: freshness window (FIFO) vs expiration date (FEFO).
DO $$ BEGIN
  CREATE TYPE "RotationMode" AS ENUM ('FRESHNESS_WINDOW', 'EXPIRATION_DATE');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE "products"
  ADD COLUMN IF NOT EXISTS "rotation_mode" "RotationMode" NOT NULL DEFAULT 'FRESHNESS_WINDOW';