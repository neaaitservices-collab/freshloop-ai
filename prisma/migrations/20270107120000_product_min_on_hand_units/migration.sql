-- FreshLoop: optional per-SKU minimum on-hand in sellable units.
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "min_on_hand_units" DOUBLE PRECISION;
