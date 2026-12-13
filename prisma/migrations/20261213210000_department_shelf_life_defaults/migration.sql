-- Department defaults for shelf-life / rotation; product rotation override timestamp.
ALTER TABLE "department_refs" ADD COLUMN "default_rotation_mode" "RotationMode";
ALTER TABLE "department_refs" ADD COLUMN "default_shelf_life_days" INTEGER;
ALTER TABLE "department_refs" ADD COLUMN "default_pull_days" INTEGER;

ALTER TABLE "products" ADD COLUMN "rotation_mode_set_at" TIMESTAMPTZ(3);