ALTER TABLE "store_settings" ADD COLUMN "cycle_count_top_n" INTEGER NOT NULL DEFAULT 20;
ALTER TABLE "store_settings" ADD COLUMN "weekly_cycle_count_enabled" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "store_settings" ADD COLUMN "monthly_full_count_enabled" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "store_settings" ADD COLUMN "last_weekly_cycle_count_at" TIMESTAMP(3);
ALTER TABLE "store_settings" ADD COLUMN "last_monthly_full_count_at" TIMESTAMP(3);