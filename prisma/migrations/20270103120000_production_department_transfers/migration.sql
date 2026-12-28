-- CreateEnum
CREATE TYPE "ProductionDepartmentTransferStatus" AS ENUM ('PENDING', 'CONFIRMED', 'CANCELLED');

-- CreateTable
CREATE TABLE "production_department_transfers" (
    "id" TEXT NOT NULL,
    "store_id" TEXT NOT NULL,
    "product_id" TEXT NOT NULL,
    "destination_department" "Department" NOT NULL,
    "quantity_sent" DOUBLE PRECISION NOT NULL,
    "quantity_received" DOUBLE PRECISION,
    "status" "ProductionDepartmentTransferStatus" NOT NULL,
    "sent_by_staff_id" TEXT NOT NULL,
    "sent_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "confirmed_by_staff_id" TEXT,
    "confirmed_at" TIMESTAMP(3),
    "note" TEXT,
    "client_mutation_id" TEXT,
    "confirm_mutation_id" TEXT,

    CONSTRAINT "production_department_transfers_pkey" PRIMARY KEY ("id")
);

-- AlterTable
ALTER TABLE "inventory_lots" ADD COLUMN "department" "Department";

-- CreateIndex
CREATE UNIQUE INDEX "production_department_transfers_client_mutation_id_key" ON "production_department_transfers"("client_mutation_id");

-- CreateIndex
CREATE UNIQUE INDEX "production_department_transfers_confirm_mutation_id_key" ON "production_department_transfers"("confirm_mutation_id");

-- CreateIndex
CREATE INDEX "production_department_transfers_store_id_status_idx" ON "production_department_transfers"("store_id", "status");

-- CreateIndex
CREATE INDEX "production_department_transfers_product_id_status_idx" ON "production_department_transfers"("product_id", "status");

-- CreateIndex
CREATE INDEX "inventory_lots_product_id_location_department_idx" ON "inventory_lots"("product_id", "location", "department");

-- AddForeignKey
ALTER TABLE "production_department_transfers" ADD CONSTRAINT "production_department_transfers_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "production_department_transfers" ADD CONSTRAINT "production_department_transfers_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "public"."production_department_transfers" ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  api_role text;
BEGIN
  FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated']
  LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = api_role) THEN
      CONTINUE;
    END IF;
    EXECUTE format('REVOKE ALL ON TABLE public.production_department_transfers FROM %I', api_role);
  END LOOP;
END $$;