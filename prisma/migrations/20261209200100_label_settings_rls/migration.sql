-- Enable row level security on label_settings.
--
-- Created in 20261209200000_store_label_settings, after 20261118040000_db_lockdown,
-- so the lockdown loop never enabled RLS here.
--
-- Follows 20261205135600_store_labor_weeks_rls: Prisma owns the table, anon
-- and authenticated receive no grants, and row level security is enabled with
-- no Data API policy. Those roles are absent on plain Postgres (GitHub Actions
-- role `ci`). Missing roles are skipped.
--
-- Same lock cap as 20261118040000_db_lockdown. The whole migration is one
-- transaction so a failed statement cannot leave RLS on without the revoke.
-- Prisma must not open a second transaction around this file.
-- ENABLE ROW LEVEL SECURITY and REVOKE ALL are idempotent.

BEGIN;

SET LOCAL lock_timeout = '5s';

ALTER TABLE "public"."label_settings" ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  api_role text;
BEGIN
  FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated']
  LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = api_role) THEN
      CONTINUE;
    END IF;
    EXECUTE format('REVOKE ALL ON TABLE public.label_settings FROM %I', api_role);
  END LOOP;
END
$$;

COMMIT;