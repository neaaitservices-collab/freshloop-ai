-- Receive list and open invoice scan lookups on page load.

CREATE INDEX IF NOT EXISTS "receiving_deliveries_created_at_idx"
  ON "receiving_deliveries"("created_at" DESC);

CREATE INDEX IF NOT EXISTS "invoice_ocr_drafts_staff_open_idx"
  ON "invoice_ocr_drafts"("staff_id", "created_at" DESC)
  WHERE "consumed_at" IS NULL;