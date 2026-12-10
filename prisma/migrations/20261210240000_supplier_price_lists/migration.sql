CREATE TYPE "SupplierPriceListStatus" AS ENUM ('DRAFT', 'ACTIVE', 'SUPERSEDED');

CREATE TABLE "supplier_price_lists" (
    "id" TEXT NOT NULL,
    "store_id" TEXT NOT NULL,
    "supplier_id" TEXT NOT NULL,
    "effective_from" TIMESTAMP(3) NOT NULL,
    "uploaded_by" TEXT NOT NULL,
    "status" "SupplierPriceListStatus" NOT NULL DEFAULT 'DRAFT',
    "source_file_name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "supplier_price_lists_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "supplier_price_lists_supplier_id_status_idx" ON "supplier_price_lists"("supplier_id", "status");

CREATE TABLE "supplier_price_list_lines" (
    "id" TEXT NOT NULL,
    "list_id" TEXT NOT NULL,
    "supplier_sku" TEXT,
    "product_id" TEXT,
    "raw_name" TEXT NOT NULL,
    "pack_description" TEXT,
    "unit_cost" DOUBLE PRECISION NOT NULL,
    "unit" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "supplier_price_list_lines_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "supplier_price_list_lines_list_id_idx" ON "supplier_price_list_lines"("list_id");

ALTER TABLE "supplier_price_lists" ADD CONSTRAINT "supplier_price_lists_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "supplier_price_lists" ADD CONSTRAINT "supplier_price_lists_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "supplier_price_list_lines" ADD CONSTRAINT "supplier_price_list_lines_list_id_fkey" FOREIGN KEY ("list_id") REFERENCES "supplier_price_lists"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "supplier_price_list_lines" ADD CONSTRAINT "supplier_price_list_lines_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE SET NULL ON UPDATE CASCADE;