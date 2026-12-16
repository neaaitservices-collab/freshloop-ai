-- Enable row level security on count_requests.
--
-- Created after 20261216150000_count_requests, mirroring 20261210210100_count_sessions_rls.
-- Prisma must not open a second transaction around this file.

BEGIN;

SET LOCAL lock_timeout = '5s';

ALTER TABLE "public"."count_requests" ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  api_role text;
BEGIN
  FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated']
  LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = api_role) THEN
      CONTINUE;
    END IF;
    EXECUTE format('REVOKE ALL ON TABLE public.count_requests FROM %I', api_role);
  END LOOP;
END
$$;

COMMIT;