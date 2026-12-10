-- Enable row level security on count_sessions and count_lines.
--
-- Created after 20261210210000_count_sessions, mirroring 20261205141600_catalog_units_rls.
-- Prisma must not open a second transaction around this file.

BEGIN;

SET LOCAL lock_timeout = '5s';

ALTER TABLE "public"."count_sessions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."count_lines" ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  api_role text;
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['count_sessions', 'count_lines']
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