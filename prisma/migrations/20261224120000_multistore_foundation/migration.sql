-- Multi-store Sprint 1: nullable store_id, capability toggles, backfill, insert triggers.

ALTER TABLE "stores" ADD COLUMN IF NOT EXISTS "has_retail_floor" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "stores" ADD COLUMN IF NOT EXISTS "can_transfer_out" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "Inventory_Transactions" ADD COLUMN IF NOT EXISTS "store_id" TEXT;
ALTER TABLE "inventory_lots" ADD COLUMN IF NOT EXISTS "store_id" TEXT;
ALTER TABLE "inventory_items" ADD COLUMN IF NOT EXISTS "store_id" TEXT;
ALTER TABLE "receiving_deliveries" ADD COLUMN IF NOT EXISTS "store_id" TEXT;
ALTER TABLE "manufacturing_operations" ADD COLUMN IF NOT EXISTS "store_id" TEXT;
ALTER TABLE "markdown_events" ADD COLUMN IF NOT EXISTS "store_id" TEXT;
ALTER TABLE "vendor_invoices" ADD COLUMN IF NOT EXISTS "store_id" TEXT;
ALTER TABLE "purchase_order_emails" ADD COLUMN IF NOT EXISTS "store_id" TEXT;
ALTER TABLE "floor_bundle_promos" ADD COLUMN IF NOT EXISTS "store_id" TEXT;
ALTER TABLE "staff_users" ADD COLUMN IF NOT EXISTS "store_id" TEXT;

CREATE INDEX IF NOT EXISTS "Inventory_Transactions_store_id_idx" ON "Inventory_Transactions"("store_id");
CREATE INDEX IF NOT EXISTS "inventory_lots_store_id_idx" ON "inventory_lots"("store_id");
CREATE INDEX IF NOT EXISTS "inventory_items_store_id_idx" ON "inventory_items"("store_id");
CREATE INDEX IF NOT EXISTS "receiving_deliveries_store_id_idx" ON "receiving_deliveries"("store_id");
CREATE INDEX IF NOT EXISTS "manufacturing_operations_store_id_idx" ON "manufacturing_operations"("store_id");
CREATE INDEX IF NOT EXISTS "markdown_events_store_id_idx" ON "markdown_events"("store_id");
CREATE INDEX IF NOT EXISTS "vendor_invoices_store_id_idx" ON "vendor_invoices"("store_id");
CREATE INDEX IF NOT EXISTS "purchase_order_emails_store_id_idx" ON "purchase_order_emails"("store_id");
CREATE INDEX IF NOT EXISTS "floor_bundle_promos_store_id_idx" ON "floor_bundle_promos"("store_id");
CREATE INDEX IF NOT EXISTS "staff_users_store_id_idx" ON "staff_users"("store_id");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Inventory_Transactions_store_id_fkey') THEN
    ALTER TABLE "Inventory_Transactions" ADD CONSTRAINT "Inventory_Transactions_store_id_fkey"
      FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'inventory_lots_store_id_fkey') THEN
    ALTER TABLE "inventory_lots" ADD CONSTRAINT "inventory_lots_store_id_fkey"
      FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'inventory_items_store_id_fkey') THEN
    ALTER TABLE "inventory_items" ADD CONSTRAINT "inventory_items_store_id_fkey"
      FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'receiving_deliveries_store_id_fkey') THEN
    ALTER TABLE "receiving_deliveries" ADD CONSTRAINT "receiving_deliveries_store_id_fkey"
      FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'manufacturing_operations_store_id_fkey') THEN
    ALTER TABLE "manufacturing_operations" ADD CONSTRAINT "manufacturing_operations_store_id_fkey"
      FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'markdown_events_store_id_fkey') THEN
    ALTER TABLE "markdown_events" ADD CONSTRAINT "markdown_events_store_id_fkey"
      FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'vendor_invoices_store_id_fkey') THEN
    ALTER TABLE "vendor_invoices" ADD CONSTRAINT "vendor_invoices_store_id_fkey"
      FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'purchase_order_emails_store_id_fkey') THEN
    ALTER TABLE "purchase_order_emails" ADD CONSTRAINT "purchase_order_emails_store_id_fkey"
      FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'floor_bundle_promos_store_id_fkey') THEN
    ALTER TABLE "floor_bundle_promos" ADD CONSTRAINT "floor_bundle_promos_store_id_fkey"
      FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_users_store_id_fkey') THEN
    ALTER TABLE "staff_users" ADD CONSTRAINT "staff_users_store_id_fkey"
      FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

UPDATE "Inventory_Transactions" SET "store_id" = (SELECT "id" FROM "stores" ORDER BY "createdAt" ASC, "id" ASC LIMIT 1) WHERE "store_id" IS NULL;
UPDATE "inventory_lots" SET "store_id" = (SELECT "id" FROM "stores" ORDER BY "createdAt" ASC, "id" ASC LIMIT 1) WHERE "store_id" IS NULL;
UPDATE "inventory_items" SET "store_id" = (SELECT "id" FROM "stores" ORDER BY "createdAt" ASC, "id" ASC LIMIT 1) WHERE "store_id" IS NULL;
UPDATE "receiving_deliveries" SET "store_id" = (SELECT "id" FROM "stores" ORDER BY "createdAt" ASC, "id" ASC LIMIT 1) WHERE "store_id" IS NULL;
UPDATE "manufacturing_operations" SET "store_id" = (SELECT "id" FROM "stores" ORDER BY "createdAt" ASC, "id" ASC LIMIT 1) WHERE "store_id" IS NULL;
UPDATE "markdown_events" SET "store_id" = (SELECT "id" FROM "stores" ORDER BY "createdAt" ASC, "id" ASC LIMIT 1) WHERE "store_id" IS NULL;
UPDATE "vendor_invoices" SET "store_id" = (SELECT "id" FROM "stores" ORDER BY "createdAt" ASC, "id" ASC LIMIT 1) WHERE "store_id" IS NULL;
UPDATE "purchase_order_emails" SET "store_id" = (SELECT "id" FROM "stores" ORDER BY "createdAt" ASC, "id" ASC LIMIT 1) WHERE "store_id" IS NULL;
UPDATE "floor_bundle_promos" SET "store_id" = (SELECT "id" FROM "stores" ORDER BY "createdAt" ASC, "id" ASC LIMIT 1) WHERE "store_id" IS NULL;

UPDATE "staff_users" SET "store_id" = (SELECT "id" FROM "stores" ORDER BY "createdAt" ASC, "id" ASC LIMIT 1)
WHERE "store_id" IS NULL AND "role" <> 'ADMIN';

CREATE OR REPLACE FUNCTION freshloop_stamp_row_store_id()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW."store_id" IS NULL THEN
    NEW."store_id" := (SELECT "id" FROM "stores" ORDER BY "createdAt" ASC, "id" ASC LIMIT 1);
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS freshloop_stamp_store_id_inventory_transactions ON "Inventory_Transactions";
CREATE TRIGGER freshloop_stamp_store_id_inventory_transactions
  BEFORE INSERT ON "Inventory_Transactions"
  FOR EACH ROW EXECUTE FUNCTION freshloop_stamp_row_store_id();

DROP TRIGGER IF EXISTS freshloop_stamp_store_id_inventory_lots ON "inventory_lots";
CREATE TRIGGER freshloop_stamp_store_id_inventory_lots
  BEFORE INSERT ON "inventory_lots"
  FOR EACH ROW EXECUTE FUNCTION freshloop_stamp_row_store_id();

DROP TRIGGER IF EXISTS freshloop_stamp_store_id_inventory_items ON "inventory_items";
CREATE TRIGGER freshloop_stamp_store_id_inventory_items
  BEFORE INSERT ON "inventory_items"
  FOR EACH ROW EXECUTE FUNCTION freshloop_stamp_row_store_id();

DROP TRIGGER IF EXISTS freshloop_stamp_store_id_receiving_deliveries ON "receiving_deliveries";
CREATE TRIGGER freshloop_stamp_store_id_receiving_deliveries
  BEFORE INSERT ON "receiving_deliveries"
  FOR EACH ROW EXECUTE FUNCTION freshloop_stamp_row_store_id();

DROP TRIGGER IF EXISTS freshloop_stamp_store_id_manufacturing_operations ON "manufacturing_operations";
CREATE TRIGGER freshloop_stamp_store_id_manufacturing_operations
  BEFORE INSERT ON "manufacturing_operations"
  FOR EACH ROW EXECUTE FUNCTION freshloop_stamp_row_store_id();

DROP TRIGGER IF EXISTS freshloop_stamp_store_id_markdown_events ON "markdown_events";
CREATE TRIGGER freshloop_stamp_store_id_markdown_events
  BEFORE INSERT ON "markdown_events"
  FOR EACH ROW EXECUTE FUNCTION freshloop_stamp_row_store_id();

DROP TRIGGER IF EXISTS freshloop_stamp_store_id_vendor_invoices ON "vendor_invoices";
CREATE TRIGGER freshloop_stamp_store_id_vendor_invoices
  BEFORE INSERT ON "vendor_invoices"
  FOR EACH ROW EXECUTE FUNCTION freshloop_stamp_row_store_id();

DROP TRIGGER IF EXISTS freshloop_stamp_store_id_purchase_order_emails ON "purchase_order_emails";
CREATE TRIGGER freshloop_stamp_store_id_purchase_order_emails
  BEFORE INSERT ON "purchase_order_emails"
  FOR EACH ROW EXECUTE FUNCTION freshloop_stamp_row_store_id();

DROP TRIGGER IF EXISTS freshloop_stamp_store_id_floor_bundle_promos ON "floor_bundle_promos";
CREATE TRIGGER freshloop_stamp_store_id_floor_bundle_promos
  BEFORE INSERT ON "floor_bundle_promos"
  FOR EACH ROW EXECUTE FUNCTION freshloop_stamp_row_store_id();