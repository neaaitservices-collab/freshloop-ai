-- Multi-store Sprint 4: nullable store_id on supplier invoice identity documents.

ALTER TABLE "supplier_invoice_documents" ADD COLUMN IF NOT EXISTS "store_id" TEXT;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'supplier_invoice_documents_store_id_fkey') THEN
    ALTER TABLE "supplier_invoice_documents" ADD CONSTRAINT "supplier_invoice_documents_store_id_fkey"
      FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "supplier_invoice_documents_store_id_idx" ON "supplier_invoice_documents"("store_id");

UPDATE "supplier_invoice_documents" SET "store_id" = (SELECT "id" FROM "stores" ORDER BY "createdAt" ASC, "id" ASC LIMIT 1) WHERE "store_id" IS NULL;

DROP INDEX IF EXISTS "supplier_invoice_documents_supplier_id_invoice_key_invoice_date";

CREATE UNIQUE INDEX IF NOT EXISTS "supplier_invoice_documents_store_id_supplier_id_invoice_key_inv"
ON "supplier_invoice_documents"("store_id", "supplier_id", "invoice_key", "invoice_date_key");

DROP TRIGGER IF EXISTS freshloop_stamp_store_id_supplier_invoice_documents ON "supplier_invoice_documents";
CREATE TRIGGER freshloop_stamp_store_id_supplier_invoice_documents
  BEFORE INSERT ON "supplier_invoice_documents"
  FOR EACH ROW
  EXECUTE FUNCTION freshloop_stamp_row_store_id();