-- New label_settings rows default to the fluid legacy layout (no fixed @page size).
ALTER TABLE "label_settings" ALTER COLUMN "size_preset" SET DEFAULT 'legacy';