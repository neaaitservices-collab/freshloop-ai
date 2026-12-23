-- Multi-store Sprint 4: nullable store_id on invoice OCR drafts.

ALTER TABLE "invoice_ocr_drafts" ADD COLUMN IF NOT EXISTS "store_id" TEXT;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoice_ocr_drafts_store_id_fkey') THEN
    ALTER TABLE "invoice_ocr_drafts" ADD CONSTRAINT "invoice_ocr_drafts_store_id_fkey"
      FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "invoice_ocr_drafts_store_id_idx" ON "invoice_ocr_drafts"("store_id");

UPDATE "invoice_ocr_drafts" SET "store_id" = (SELECT "id" FROM "stores" ORDER BY "createdAt" ASC, "id" ASC LIMIT 1) WHERE "store_id" IS NULL;

DROP TRIGGER IF EXISTS freshloop_stamp_store_id_invoice_ocr_drafts ON "invoice_ocr_drafts";
CREATE TRIGGER freshloop_stamp_store_id_invoice_ocr_drafts
  BEFORE INSERT ON "invoice_ocr_drafts"
  FOR EACH ROW
  EXECUTE FUNCTION freshloop_stamp_row_store_id();