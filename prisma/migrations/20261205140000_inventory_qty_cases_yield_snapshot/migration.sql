-- Additive: on-hand cases + immutable yield snapshot on ledger rows and lots.
ALTER TABLE "Inventory_Transactions"
  ADD COLUMN IF NOT EXISTS "qty_cases" DECIMAL(18, 6),
  ADD COLUMN IF NOT EXISTS "snapshot_pack_size" DECIMAL(18, 6),
  ADD COLUMN IF NOT EXISTS "snapshot_pack_unit" TEXT,
  ADD COLUMN IF NOT EXISTS "snapshot_yield_multiplier" DECIMAL(18, 6),
  ADD COLUMN IF NOT EXISTS "snapshot_split_factor" DECIMAL(18, 6),
  ADD COLUMN IF NOT EXISTS "snapshot_sellable_per_case" DECIMAL(18, 6);

ALTER TABLE "inventory_lots"
  ADD COLUMN IF NOT EXISTS "qty_cases" DECIMAL(18, 6),
  ADD COLUMN IF NOT EXISTS "snapshot_pack_size" DECIMAL(18, 6),
  ADD COLUMN IF NOT EXISTS "snapshot_pack_unit" TEXT,
  ADD COLUMN IF NOT EXISTS "snapshot_yield_multiplier" DECIMAL(18, 6),
  ADD COLUMN IF NOT EXISTS "snapshot_split_factor" DECIMAL(18, 6),
  ADD COLUMN IF NOT EXISTS "snapshot_sellable_per_case" DECIMAL(18, 6);