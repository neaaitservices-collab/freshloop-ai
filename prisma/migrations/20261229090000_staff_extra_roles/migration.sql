ALTER TABLE "staff_users" ADD COLUMN IF NOT EXISTS "extra_roles" "Role"[] NOT NULL DEFAULT ARRAY[]::"Role"[];
