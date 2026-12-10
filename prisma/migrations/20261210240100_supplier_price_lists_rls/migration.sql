BEGIN;

SET LOCAL lock_timeout = '5s';

ALTER TABLE "public"."supplier_price_lists" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."supplier_price_list_lines" ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  api_role text;
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['supplier_price_lists', 'supplier_price_list_lines']
  LOOP
    FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated']
    LOOP
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = api_role) THEN
        CONTINUE;
      END IF;
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM %I', tbl, api_role);
    END LOOP;
  END LOOP;
END
$$;

COMMIT;