-- Unit catalog + product / receiving line unit metadata.
CREATE TYPE "UnitDimension" AS ENUM ('weight', 'volume', 'count', 'container');

CREATE TABLE "catalog_units" (
  "id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "abbreviation" TEXT NOT NULL,
  "dimension" "UnitDimension" NOT NULL,
  "factor_to_base" DECIMAL(18, 6) NOT NULL,
  "archived" BOOLEAN NOT NULL DEFAULT false,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "catalog_units_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "catalog_units_abbreviation_key" ON "catalog_units"("abbreviation");
CREATE INDEX "catalog_units_archived_name_idx" ON "catalog_units"("archived", "name");

ALTER TABLE "products"
  ADD COLUMN "pack_unit_id" TEXT,
  ADD COLUMN "yield_unit_id" TEXT,
  ADD COLUMN "yield_multiplier" DOUBLE PRECISION DEFAULT 1;

ALTER TABLE "products"
  ADD CONSTRAINT "products_pack_unit_id_fkey"
    FOREIGN KEY ("pack_unit_id") REFERENCES "catalog_units"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "products_yield_unit_id_fkey"
    FOREIGN KEY ("yield_unit_id") REFERENCES "catalog_units"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "receiving_deliveries"
  ADD COLUMN "pack_unit_abbrev" TEXT,
  ADD COLUMN "yield_unit_abbrev" TEXT,
  ADD COLUMN "yield_multiplier" DOUBLE PRECISION,
  ADD COLUMN "original_quantity" DOUBLE PRECISION,
  ADD COLUMN "original_unit_abbrev" TEXT;

INSERT INTO "catalog_units" ("id", "name", "abbreviation", "dimension", "factor_to_base", "archived", "updated_at") VALUES
  ('unit-seed-g', 'Gram', 'g', 'weight', 1, false, CURRENT_TIMESTAMP),
  ('unit-seed-kg', 'Kilogram', 'kg', 'weight', 1000, false, CURRENT_TIMESTAMP),
  ('unit-seed-lb', 'Pound', 'lb', 'weight', 453.592, false, CURRENT_TIMESTAMP),
  ('unit-seed-oz', 'Ounce', 'oz', 'weight', 28.3495, false, CURRENT_TIMESTAMP),
  ('unit-seed-ml', 'Milliliter', 'ml', 'volume', 1, false, CURRENT_TIMESTAMP),
  ('unit-seed-l', 'Liter', 'L', 'volume', 1000, false, CURRENT_TIMESTAMP),
  ('unit-seed-each', 'Each', 'each', 'count', 1, false, CURRENT_TIMESTAMP),
  ('unit-seed-dozen', 'Dozen', 'dozen', 'count', 12, false, CURRENT_TIMESTAMP),
  ('unit-seed-case', 'Case', 'case', 'container', 1, false, CURRENT_TIMESTAMP),
  ('unit-seed-bag', 'Bag', 'bag', 'container', 1, false, CURRENT_TIMESTAMP),
  ('unit-seed-box', 'Box', 'box', 'container', 1, false, CURRENT_TIMESTAMP),
  ('unit-seed-flat', 'Flat', 'flat', 'container', 1, false, CURRENT_TIMESTAMP),
  ('unit-seed-tray', 'Tray', 'tray', 'container', 1, false, CURRENT_TIMESTAMP),
  ('unit-seed-pail', 'Pail', 'pail', 'container', 1, false, CURRENT_TIMESTAMP),
  ('unit-seed-pc', 'Piece', 'pc', 'count', 1, false, CURRENT_TIMESTAMP);