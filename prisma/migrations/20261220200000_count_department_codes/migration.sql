ALTER TABLE "count_sessions" ADD COLUMN IF NOT EXISTS "scope_department_code" TEXT;

ALTER TABLE "count_requests" ADD COLUMN IF NOT EXISTS "department_codes" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

UPDATE "count_sessions"
SET "scope_department_code" = "scope_department"::text
WHERE "scope_department" IS NOT NULL
  AND "scope_department_code" IS NULL;

UPDATE "count_requests"
SET "department_codes" = ARRAY(SELECT d::text FROM unnest("departments") AS d)
WHERE cardinality("department_codes") = 0
  AND cardinality("departments") > 0;