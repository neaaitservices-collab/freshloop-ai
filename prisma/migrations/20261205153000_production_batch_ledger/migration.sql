-- Production batch ledger transaction types and operation lifecycle columns.
ALTER TYPE "TransactionType" ADD VALUE IF NOT EXISTS 'Production_Consume';
ALTER TYPE "TransactionType" ADD VALUE IF NOT EXISTS 'Production_Output';

CREATE TYPE "ManufacturingOperationStatus" AS ENUM ('draft', 'confirmed', 'posted', 'void');

ALTER TABLE "manufacturing_operations"
  ADD COLUMN IF NOT EXISTS "recipe_id" TEXT,
  ADD COLUMN IF NOT EXISTS "output_product_id" TEXT,
  ADD COLUMN IF NOT EXISTS "output_qty_cases" DECIMAL(18, 6),
  ADD COLUMN IF NOT EXISTS "total_cost" DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS "status" "ManufacturingOperationStatus" NOT NULL DEFAULT 'draft',
  ADD COLUMN IF NOT EXISTS "staff_id" TEXT;

ALTER TABLE "manufacturing_operations"
  ADD CONSTRAINT "manufacturing_operations_recipe_id_fkey"
    FOREIGN KEY ("recipe_id") REFERENCES "recipes"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "manufacturing_operations_output_product_id_fkey"
    FOREIGN KEY ("output_product_id") REFERENCES "products"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX IF NOT EXISTS "manufacturing_operations_recipe_id_status_created_at_idx"
  ON "manufacturing_operations"("recipe_id", "status", "created_at");
CREATE INDEX IF NOT EXISTS "manufacturing_operations_output_product_id_status_idx"
  ON "manufacturing_operations"("output_product_id", "status");