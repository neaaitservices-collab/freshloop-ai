-- Weekly labor savings for owner ROI + configurable FreshLoop monthly cost.
-- Deploy: Supabase backup → "Database migrate (production)" workflow → merge app.

CREATE TABLE "store_labor_weeks" (
    "id" TEXT NOT NULL,
    "store_id" TEXT NOT NULL,
    "week_start" DATE NOT NULL,
    "hours_saved" DECIMAL(10,2) NOT NULL,
    "hourly_rate_cents" INTEGER NOT NULL,
    "created_by" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "store_labor_weeks_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "store_labor_weeks_store_id_week_start_key" ON "store_labor_weeks"("store_id", "week_start");

CREATE INDEX "store_labor_weeks_store_id_week_start_idx" ON "store_labor_weeks"("store_id", "week_start");

ALTER TABLE "store_labor_weeks"
    ADD CONSTRAINT "store_labor_weeks_store_id_fkey"
    FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "store_settings" ADD COLUMN IF NOT EXISTS "freshloop_monthly_cost_cents" INTEGER;