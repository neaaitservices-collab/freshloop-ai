-- Department defaults for shelf-life / rotation; product rotation override timestamp.
ALTER TABLE "department_refs" ADD COLUMN "default_rotation_mode" "RotationMode";
ALTER TABLE "department_refs" ADD COLUMN "default_shelf_life_days" INTEGER;
ALTER TABLE "department_refs" ADD COLUMN "default_pull_days" INTEGER;

ALTER TABLE "products" ADD COLUMN "rotation_mode_set_at" TIMESTAMPTZ(3);

-- Legacy FEFO rows already on disk count as an explicit clerk pick.
UPDATE "products" SET "rotation_mode_set_at" = NOW() WHERE "rotation_mode" <> 'FRESHNESS_WINDOW';