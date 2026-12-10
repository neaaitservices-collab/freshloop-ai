-- Physical count sessions (blind count lines).

CREATE TYPE "CountSessionStatus" AS ENUM ('DRAFT', 'SUBMITTED', 'APPROVED', 'CANCELLED');

CREATE TABLE "count_sessions" (
    "id" TEXT NOT NULL,
    "store_id" TEXT NOT NULL,
    "scope_location" "InventoryLocation",
    "scope_department" "Department",
    "status" "CountSessionStatus" NOT NULL DEFAULT 'DRAFT',
    "started_by" TEXT NOT NULL,
    "submitted_by" TEXT,
    "approved_by" TEXT,
    "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "submitted_at" TIMESTAMP(3),
    "approved_at" TIMESTAMP(3),
    "cancelled_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "count_sessions_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "count_sessions_store_id_status_started_at_idx" ON "count_sessions"("store_id", "status", "started_at" DESC);

CREATE TABLE "count_lines" (
    "id" TEXT NOT NULL,
    "session_id" TEXT NOT NULL,
    "product_id" TEXT NOT NULL,
    "location" "InventoryLocation" NOT NULL,
    "counted_qty" DOUBLE PRECISION NOT NULL,
    "unit" TEXT NOT NULL,
    "counted_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "counted_by" TEXT NOT NULL,
    "expected_qty_at_count" DOUBLE PRECISION,
    "unit_cost_at_count" DOUBLE PRECISION NOT NULL,
    "reason_code" TEXT,
    "reason_note" TEXT,
    "recount_requested" BOOLEAN NOT NULL DEFAULT false,
    "pending_vendor_credit" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "count_lines_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "count_lines_session_id_product_id_location_key" ON "count_lines"("session_id", "product_id", "location");
CREATE INDEX "count_lines_session_id_counted_at_idx" ON "count_lines"("session_id", "counted_at");

ALTER TABLE "count_sessions" ADD CONSTRAINT "count_sessions_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "count_lines" ADD CONSTRAINT "count_lines_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "count_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "count_lines" ADD CONSTRAINT "count_lines_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;