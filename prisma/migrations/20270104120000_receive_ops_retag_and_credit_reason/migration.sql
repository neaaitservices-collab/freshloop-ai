-- AlterTable
ALTER TABLE "receiving_dispositions" ADD COLUMN "credit_reason" TEXT;

-- CreateTable
CREATE TABLE "price_retag_tasks" (
    "id" TEXT NOT NULL,
    "store_id" TEXT,
    "vendor_invoice_id" TEXT NOT NULL,
    "created_by" TEXT NOT NULL,
    "assigned_role" TEXT NOT NULL DEFAULT 'STORE_MANAGER',
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMP(3),

    CONSTRAINT "price_retag_tasks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "price_retag_task_lines" (
    "id" TEXT NOT NULL,
    "task_id" TEXT NOT NULL,
    "product_id" TEXT NOT NULL,
    "item_name" TEXT NOT NULL,
    "old_unit_cost" DOUBLE PRECISION NOT NULL,
    "new_unit_cost" DOUBLE PRECISION NOT NULL,
    "shelf_price_at_post" DOUBLE PRECISION,
    "suggested_35" DOUBLE PRECISION,
    "suggested_40" DOUBLE PRECISION,
    "done_at" TIMESTAMP(3),
    "done_by" TEXT,

    CONSTRAINT "price_retag_task_lines_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "price_retag_tasks_vendor_invoice_id_key" ON "price_retag_tasks"("vendor_invoice_id");

-- CreateIndex
CREATE INDEX "price_retag_tasks_store_id_status_idx" ON "price_retag_tasks"("store_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "price_retag_task_lines_task_id_product_id_key" ON "price_retag_task_lines"("task_id", "product_id");

-- AddForeignKey
ALTER TABLE "price_retag_task_lines" ADD CONSTRAINT "price_retag_task_lines_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "price_retag_tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "public"."price_retag_tasks" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."price_retag_task_lines" ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  api_role text;
BEGIN
  FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated']
  LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = api_role) THEN
      CONTINUE;
    END IF;
    EXECUTE format('REVOKE ALL ON TABLE public.price_retag_tasks FROM %I', api_role);
    EXECUTE format('REVOKE ALL ON TABLE public.price_retag_task_lines FROM %I', api_role);
  END LOOP;
END $$;