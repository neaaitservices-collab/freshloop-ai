-- Manager-requested fiscal counts (additive to weekly/monthly cycle schedule).

CREATE TYPE "CountRequestScope" AS ENUM ('STORE', 'DEPARTMENTS');
CREATE TYPE "CountRequestStatus" AS ENUM ('OPEN', 'STARTED', 'COMPLETED', 'CANCELLED');

CREATE TABLE "count_requests" (
    "id" TEXT NOT NULL,
    "store_id" TEXT NOT NULL,
    "due_date" DATE NOT NULL,
    "scope" "CountRequestScope" NOT NULL,
    "departments" "Department"[] DEFAULT ARRAY[]::"Department"[],
    "note" TEXT,
    "status" "CountRequestStatus" NOT NULL DEFAULT 'OPEN',
    "created_by" TEXT NOT NULL,
    "count_session_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "count_requests_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "count_requests_count_session_id_key" ON "count_requests"("count_session_id");
CREATE INDEX "count_requests_store_id_status_due_date_idx" ON "count_requests"("store_id", "status", "due_date");

ALTER TABLE "count_requests" ADD CONSTRAINT "count_requests_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "count_sessions" ADD COLUMN "count_request_id" TEXT;
CREATE INDEX "count_sessions_count_request_id_idx" ON "count_sessions"("count_request_id");
ALTER TABLE "count_sessions" ADD CONSTRAINT "count_sessions_count_request_id_fkey" FOREIGN KEY ("count_request_id") REFERENCES "count_requests"("id") ON DELETE SET NULL ON UPDATE CASCADE;