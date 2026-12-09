-- Receive list, open invoice scan, and admin expiration lookups on page load.

CREATE INDEX IF NOT EXISTS "receiving_deliveries_created_at_idx"
  ON "receiving_deliveries"("created_at" DESC);

CREATE INDEX IF NOT EXISTS "invoice_ocr_drafts_staff_open_idx"
  ON "invoice_ocr_drafts"("staff_id", "created_at" DESC)
  WHERE "consumed_at" IS NULL;

CREATE INDEX IF NOT EXISTS "Inventory_Transactions_product_expiration_ts_idx"
  ON "Inventory_Transactions"("Product_ID", "timestamp" DESC)
  WHERE "expirationDate" IS NOT NULL;