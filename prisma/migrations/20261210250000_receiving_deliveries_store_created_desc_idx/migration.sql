-- Newest-first receiving list (listReceivingDeliveryLogs) orders by created_at DESC
-- and does not filter. receiving_deliveries has no store_id column.

CREATE INDEX IF NOT EXISTS "receiving_deliveries_store_created_desc_idx"
  ON "receiving_deliveries" ("created_at" DESC);
