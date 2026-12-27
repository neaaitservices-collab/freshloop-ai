BEGIN;

SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS "inventory_lot_consumptions" (
  "id" TEXT NOT NULL,
  "transaction_id" TEXT NOT NULL,
  "lot_id" TEXT NOT NULL,
  "product_id" TEXT NOT NULL,
  "store_id" TEXT,
  "qty" DOUBLE PRECISION NOT NULL,
  "unit_cost" DOUBLE PRECISION NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "inventory_lot_consumptions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "inventory_lot_consumptions_transaction_id_fkey" FOREIGN KEY ("transaction_id") REFERENCES "Inventory_Transactions"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "inventory_lot_consumptions_lot_id_fkey" FOREIGN KEY ("lot_id") REFERENCES "inventory_lots"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "inventory_lot_consumptions_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "inventory_lot_consumptions_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "inventory_lot_consumptions_transaction_id_idx" ON "inventory_lot_consumptions"("transaction_id");
CREATE INDEX IF NOT EXISTS "inventory_lot_consumptions_lot_id_idx" ON "inventory_lot_consumptions"("lot_id");
CREATE INDEX IF NOT EXISTS "inventory_lot_consumptions_product_id_created_at_idx" ON "inventory_lot_consumptions"("product_id", "created_at");
CREATE INDEX IF NOT EXISTS "inventory_lot_consumptions_store_id_idx" ON "inventory_lot_consumptions"("store_id");

ALTER TABLE "public"."inventory_lot_consumptions" ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  api_role text;
BEGIN
  FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated']
  LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = api_role) THEN
      CONTINUE;
    END IF;
    EXECUTE format('REVOKE ALL ON TABLE public.inventory_lot_consumptions FROM %I', api_role);
  END LOOP;
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'freshloop_stamp_row_store_id') THEN
    DROP TRIGGER IF EXISTS freshloop_stamp_store_id_inventory_lot_consumptions ON "inventory_lot_consumptions";
    CREATE TRIGGER freshloop_stamp_store_id_inventory_lot_consumptions
      BEFORE INSERT ON "inventory_lot_consumptions"
      FOR EACH ROW
      EXECUTE FUNCTION freshloop_stamp_row_store_id();
  END IF;
END $$;

COMMIT;