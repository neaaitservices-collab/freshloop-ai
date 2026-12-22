-- Admin "Keep separate" pairs for duplicate SKU cleanup (dismissed catalog duplicate groups).

BEGIN;

SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS "catalog_duplicate_dismissals" (
  "id" TEXT NOT NULL,
  "product_a_id" TEXT NOT NULL,
  "product_b_id" TEXT NOT NULL,
  "dismissed_by_id" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "catalog_duplicate_dismissals_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "catalog_duplicate_dismissals_product_a_id_product_b_id_key"
  ON "catalog_duplicate_dismissals" ("product_a_id", "product_b_id");

ALTER TABLE "public"."catalog_duplicate_dismissals" ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  api_role text;
BEGIN
  FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated']
  LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = api_role) THEN
      CONTINUE;
    END IF;
    EXECUTE format('REVOKE ALL ON TABLE public.catalog_duplicate_dismissals FROM %I', api_role);
  END LOOP;
END
$$;

COMMIT;