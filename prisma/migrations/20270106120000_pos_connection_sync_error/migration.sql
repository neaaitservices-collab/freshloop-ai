ALTER TABLE "pos_connections"
  ADD COLUMN IF NOT EXISTS "last_sync_error" TEXT,
  ADD COLUMN IF NOT EXISTS "last_sync_error_at" TIMESTAMPTZ(3);
