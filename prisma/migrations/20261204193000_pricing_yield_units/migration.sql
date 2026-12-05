-- Additive yield pricing units. Existing rows keep multiplier 1 and null measure units.
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "yield_multiplier" DECIMAL(14,6) NOT NULL DEFAULT 1;
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "pack_measure_unit" VARCHAR(16);
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "yield_measure_unit" VARCHAR(16);
