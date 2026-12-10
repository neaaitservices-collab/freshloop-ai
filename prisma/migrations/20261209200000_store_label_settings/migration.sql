-- CreateTable
CREATE TABLE "label_settings" (
    "id" TEXT NOT NULL,
    "store_id" TEXT NOT NULL,
    "logo_path" TEXT,
    "size_preset" TEXT NOT NULL DEFAULT '3x2',
    "custom_width_mm" DOUBLE PRECISION,
    "custom_height_mm" DOUBLE PRECISION,
    "show_name" BOOLEAN NOT NULL DEFAULT true,
    "show_price" BOOLEAN NOT NULL DEFAULT true,
    "show_unit_price" BOOLEAN NOT NULL DEFAULT false,
    "show_ingredients" BOOLEAN NOT NULL DEFAULT true,
    "show_allergens" BOOLEAN NOT NULL DEFAULT true,
    "show_made_on" BOOLEAN NOT NULL DEFAULT true,
    "show_best_before" BOOLEAN NOT NULL DEFAULT false,
    "show_batch" BOOLEAN NOT NULL DEFAULT false,
    "show_barcode" BOOLEAN NOT NULL DEFAULT true,
    "logo_position" TEXT NOT NULL DEFAULT 'none',
    "font_scale" TEXT NOT NULL DEFAULT 'md',
    "text_align" TEXT NOT NULL DEFAULT 'center',
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "label_settings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "label_settings_store_id_key" ON "label_settings"("store_id");

-- AddForeignKey
ALTER TABLE "label_settings" ADD CONSTRAINT "label_settings_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE CASCADE ON UPDATE CASCADE;