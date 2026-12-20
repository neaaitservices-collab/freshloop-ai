-- Default recipient for physical count report mailto compose.
ALTER TABLE "store_settings" ADD COLUMN IF NOT EXISTS "count_report_email" TEXT;