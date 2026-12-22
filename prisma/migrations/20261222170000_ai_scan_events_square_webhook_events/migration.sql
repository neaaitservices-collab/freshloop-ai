-- Ai scan audit log + Square webhook id dedupe (Sprint C).

BEGIN;

SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS "ai_scan_events" (
  "id" TEXT NOT NULL,
  "feature" TEXT NOT NULL,
  "user_id" TEXT,
  "model" TEXT,
  "status" TEXT NOT NULL,
  "page_count" INTEGER,
  "prompt_tokens" INTEGER,
  "output_tokens" INTEGER,
  "total_tokens" INTEGER,
  "latency_ms" INTEGER NOT NULL,
  "error_name" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ai_scan_events_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "ai_scan_events_created_at_idx" ON "ai_scan_events" ("created_at");
CREATE INDEX IF NOT EXISTS "ai_scan_events_user_id_created_at_idx" ON "ai_scan_events" ("user_id", "created_at");

CREATE TABLE IF NOT EXISTS "square_webhook_events" (
  "event_id" TEXT NOT NULL,
  "merchant_id" TEXT,
  "event_type" TEXT,
  "received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "square_webhook_events_pkey" PRIMARY KEY ("event_id")
);

CREATE INDEX IF NOT EXISTS "square_webhook_events_received_at_idx" ON "square_webhook_events" ("received_at");

ALTER TABLE "public"."ai_scan_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."square_webhook_events" ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  api_role text;
BEGIN
  FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated']
  LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = api_role) THEN
      CONTINUE;
    END IF;
    EXECUTE format('REVOKE ALL ON TABLE public.ai_scan_events FROM %I', api_role);
    EXECUTE format('REVOKE ALL ON TABLE public.square_webhook_events FROM %I', api_role);
  END LOOP;
END
$$;

COMMIT;