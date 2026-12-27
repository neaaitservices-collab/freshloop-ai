BEGIN;

SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS "ordering_settings" (
  "id" TEXT NOT NULL,
  "scope_key" TEXT NOT NULL,
  "store_id" TEXT,
  "lookback_days" INTEGER,
  "slow_lookback_days" INTEGER,
  "slow_threshold" DOUBLE PRECISION,
  "delivery_days" INTEGER,
  "next_order_days" INTEGER,
  "safety_days" INTEGER,
  "cap_perishables" BOOLEAN,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "ordering_settings_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ordering_settings_scope_key_key" UNIQUE ("scope_key"),
  CONSTRAINT "ordering_settings_store_id_key" UNIQUE ("store_id"),
  CONSTRAINT "ordering_settings_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

ALTER TABLE "public"."ordering_settings" ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  api_role text;
BEGIN
  FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated']
  LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = api_role) THEN
      CONTINUE;
    END IF;
    EXECUTE format('REVOKE ALL ON TABLE public.ordering_settings FROM %I', api_role);
  END LOOP;
END $$;

ALTER TABLE "purchase_order_emails" ADD COLUMN IF NOT EXISTS "line_quantities" JSONB;

COMMIT;