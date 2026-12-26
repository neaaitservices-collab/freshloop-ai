-- Multi-store Sprint 5 PR A: nullable store_id on supplier and receiving records.

ALTER TABLE "receiving_dispositions" ADD COLUMN IF NOT EXISTS "store_id" TEXT;
ALTER TABLE "supplier_activities" ADD COLUMN IF NOT EXISTS "store_id" TEXT;
ALTER TABLE "price_variance_logs" ADD COLUMN IF NOT EXISTS "store_id" TEXT;
ALTER TABLE "supplier_quality_events" ADD COLUMN IF NOT EXISTS "store_id" TEXT;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'receiving_dispositions_store_id_fkey') THEN
    ALTER TABLE "receiving_dispositions" ADD CONSTRAINT "receiving_dispositions_store_id_fkey"
      FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'supplier_activities_store_id_fkey') THEN
    ALTER TABLE "supplier_activities" ADD CONSTRAINT "supplier_activities_store_id_fkey"
      FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'price_variance_logs_store_id_fkey') THEN
    ALTER TABLE "price_variance_logs" ADD CONSTRAINT "price_variance_logs_store_id_fkey"
      FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'supplier_quality_events_store_id_fkey') THEN
    ALTER TABLE "supplier_quality_events" ADD CONSTRAINT "supplier_quality_events_store_id_fkey"
      FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "receiving_dispositions_store_id_idx" ON "receiving_dispositions"("store_id");
CREATE INDEX IF NOT EXISTS "supplier_activities_store_id_idx" ON "supplier_activities"("store_id");
CREATE INDEX IF NOT EXISTS "price_variance_logs_store_id_idx" ON "price_variance_logs"("store_id");
CREATE INDEX IF NOT EXISTS "supplier_quality_events_store_id_idx" ON "supplier_quality_events"("store_id");

UPDATE "supplier_activities" AS a
SET "store_id" = v."store_id"
FROM "vendor_invoices" AS v
WHERE a."store_id" IS NULL
  AND a."vendor_invoice_id" = v."id"
  AND v."store_id" IS NOT NULL;

UPDATE "price_variance_logs" AS p
SET "store_id" = v."store_id"
FROM "vendor_invoices" AS v
WHERE p."store_id" IS NULL
  AND p."vendor_invoice_id" = v."id"
  AND v."store_id" IS NOT NULL;

UPDATE "supplier_quality_events" AS e
SET "store_id" = v."store_id"
FROM "vendor_invoices" AS v
WHERE e."store_id" IS NULL
  AND e."vendor_invoice_id" = v."id"
  AND v."store_id" IS NOT NULL;

UPDATE "receiving_dispositions" AS d
SET "store_id" = r."store_id"
FROM "receiving_deliveries" AS r
WHERE d."store_id" IS NULL
  AND d."externalLogId" = r."id"
  AND r."store_id" IS NOT NULL;

UPDATE "receiving_dispositions" AS d
SET "store_id" = t."store_id"
FROM "Inventory_Transactions" AS t
WHERE d."store_id" IS NULL
  AND d."externalLogId" = t."id"
  AND t."store_id" IS NOT NULL;

UPDATE "supplier_quality_events" AS e
SET "store_id" = d."store_id"
FROM "receiving_dispositions" AS d
WHERE e."store_id" IS NULL
  AND e."receiving_disposition_id" = d."id"
  AND d."store_id" IS NOT NULL;

UPDATE "receiving_dispositions"
SET "store_id" = (SELECT "id" FROM "stores" ORDER BY "createdAt" ASC, "id" ASC LIMIT 1)
WHERE "store_id" IS NULL;

UPDATE "supplier_activities"
SET "store_id" = (SELECT "id" FROM "stores" ORDER BY "createdAt" ASC, "id" ASC LIMIT 1)
WHERE "store_id" IS NULL;

UPDATE "price_variance_logs"
SET "store_id" = (SELECT "id" FROM "stores" ORDER BY "createdAt" ASC, "id" ASC LIMIT 1)
WHERE "store_id" IS NULL;

UPDATE "supplier_quality_events"
SET "store_id" = (SELECT "id" FROM "stores" ORDER BY "createdAt" ASC, "id" ASC LIMIT 1)
WHERE "store_id" IS NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'freshloop_stamp_store_id_receiving_dispositions'
  ) THEN
    CREATE TRIGGER freshloop_stamp_store_id_receiving_dispositions
      BEFORE INSERT ON "receiving_dispositions"
      FOR EACH ROW
      EXECUTE FUNCTION freshloop_stamp_row_store_id();
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'freshloop_stamp_store_id_supplier_activities'
  ) THEN
    CREATE TRIGGER freshloop_stamp_store_id_supplier_activities
      BEFORE INSERT ON "supplier_activities"
      FOR EACH ROW
      EXECUTE FUNCTION freshloop_stamp_row_store_id();
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'freshloop_stamp_store_id_price_variance_logs'
  ) THEN
    CREATE TRIGGER freshloop_stamp_store_id_price_variance_logs
      BEFORE INSERT ON "price_variance_logs"
      FOR EACH ROW
      EXECUTE FUNCTION freshloop_stamp_row_store_id();
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'freshloop_stamp_store_id_supplier_quality_events'
  ) THEN
    CREATE TRIGGER freshloop_stamp_store_id_supplier_quality_events
      BEFORE INSERT ON "supplier_quality_events"
      FOR EACH ROW
      EXECUTE FUNCTION freshloop_stamp_row_store_id();
  END IF;
END $$;
