-- Add assignees captured at fiscal count request time (copied onto sessions at start).

BEGIN;

SET LOCAL lock_timeout = '5s';

ALTER TABLE "count_requests" ADD COLUMN IF NOT EXISTS "assigned_staff_ids" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

COMMIT;