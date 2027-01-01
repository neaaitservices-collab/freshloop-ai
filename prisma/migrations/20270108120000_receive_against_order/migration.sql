-- FreshLoop receive-against-order: additive enum values and nullable receive/link columns.
-- ALTER TYPE ... ADD VALUE is first and the new values are not referenced later in this file
-- (PostgreSQL cannot use a newly added enum value in the same transaction).

ALTER TYPE "PurchaseOrderEmailStatus" ADD VALUE IF NOT EXISTS 'RECEIVED';
ALTER TYPE "PurchaseOrderEmailStatus" ADD VALUE IF NOT EXISTS 'PARTIALLY_RECEIVED';

ALTER TABLE "purchase_order_emails"
  ADD COLUMN IF NOT EXISTS "received_quantities" JSONB,
  ADD COLUMN IF NOT EXISTS "received_at" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "received_by" TEXT,
  ADD COLUMN IF NOT EXISTS "linked_vendor_invoice_id" TEXT,
  ADD COLUMN IF NOT EXISTS "linked_invoice_number" TEXT,
  ADD COLUMN IF NOT EXISTS "linked_invoice_date" TEXT,
  ADD COLUMN IF NOT EXISTS "linked_ocr_draft_id" TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS "purchase_order_emails_linked_vendor_invoice_id_key"
  ON "purchase_order_emails"("linked_vendor_invoice_id");
CREATE UNIQUE INDEX IF NOT EXISTS "purchase_order_emails_linked_ocr_draft_id_key"
  ON "purchase_order_emails"("linked_ocr_draft_id");
CREATE INDEX IF NOT EXISTS "purchase_order_emails_supplier_id_status_received_at_idx"
  ON "purchase_order_emails"("supplier_id", "status", "received_at");

ALTER TABLE "vendor_invoices"
  ADD COLUMN IF NOT EXISTS "purchase_order_id" TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS "vendor_invoices_purchase_order_id_key"
  ON "vendor_invoices"("purchase_order_id");

ALTER TABLE "receiving_deliveries"
  ADD COLUMN IF NOT EXISTS "purchase_order_id" TEXT;
CREATE INDEX IF NOT EXISTS "receiving_deliveries_purchase_order_id_idx"
  ON "receiving_deliveries"("purchase_order_id");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'purchase_order_emails_linked_vendor_invoice_id_fkey'
  ) THEN
    ALTER TABLE "purchase_order_emails"
      ADD CONSTRAINT "purchase_order_emails_linked_vendor_invoice_id_fkey"
      FOREIGN KEY ("linked_vendor_invoice_id") REFERENCES "vendor_invoices"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'receiving_deliveries_purchase_order_id_fkey'
  ) THEN
    ALTER TABLE "receiving_deliveries"
      ADD CONSTRAINT "receiving_deliveries_purchase_order_id_fkey"
      FOREIGN KEY ("purchase_order_id") REFERENCES "purchase_order_emails"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
