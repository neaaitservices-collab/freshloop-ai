-- Sales sync cutoff, catalog PLU / shelf-life audit, product merge lineage.
ALTER TABLE "pos_connections" ADD COLUMN "sales_sync_from" TIMESTAMPTZ(3);

UPDATE "pos_connections" SET "sales_sync_from" = NOW() WHERE "sales_sync_from" IS NULL;

ALTER TABLE "products" ADD COLUMN "shelf_life_set_at" TIMESTAMPTZ(3);
ALTER TABLE "products" ADD COLUMN "plu_code" TEXT;
ALTER TABLE "products" ADD COLUMN "merged_into_id" TEXT;
ALTER TABLE "products" ADD COLUMN "merged_at" TIMESTAMPTZ(3);

ALTER TABLE "products" ADD CONSTRAINT "products_merged_into_id_fkey" FOREIGN KEY ("merged_into_id") REFERENCES "products"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "products_merged_into_id_idx" ON "products"("merged_into_id");