-- FreshLoop Square bundle sales: nullable bundle link on POS item matches.
-- product_id is already nullable, so this migration only adds bundle_id.

ALTER TABLE "pos_item_matches" ADD COLUMN IF NOT EXISTS "bundle_id" TEXT;

CREATE INDEX IF NOT EXISTS "pos_item_matches_bundle_id_idx" ON "pos_item_matches"("bundle_id");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'pos_item_matches_bundle_id_fkey'
  ) THEN
    ALTER TABLE "pos_item_matches"
      ADD CONSTRAINT "pos_item_matches_bundle_id_fkey"
      FOREIGN KEY ("bundle_id") REFERENCES "bundles"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END
$$;
