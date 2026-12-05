-- Additive catalogue department. Do not apply this file to production.
-- DevOps runs `npx prisma migrate deploy` after review.
-- PostgreSQL 12+ allows ADD VALUE inside a migration transaction when this
-- statement does not also use the new value as an enum. department_refs.code
-- is text, so the seed insert is safe in the same migration.

ALTER TYPE "Department" ADD VALUE IF NOT EXISTS 'BEER_ALCOHOL';

INSERT INTO "department_refs" ("id", "code", "name", "active", "sort_order")
VALUES
  ('d1000000-0000-4000-8000-000000000007', 'BEER_ALCOHOL', 'Beer & Alcohol', true, 70)
ON CONFLICT ("code") DO NOTHING;
