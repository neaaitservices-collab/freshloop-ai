CREATE TYPE "PosProvider" AS ENUM ('SQUARE', 'CLOVER', 'LIGHTSPEED', 'SHOPIFY');
CREATE TYPE "PosConnectionStatus" AS ENUM ('PENDING', 'CONNECTED', 'DISCONNECTED', 'ERROR');

CREATE TABLE "pos_connections" (
    "id" TEXT NOT NULL,
    "store_id" TEXT NOT NULL,
    "provider" "PosProvider" NOT NULL,
    "status" "PosConnectionStatus" NOT NULL DEFAULT 'PENDING',
    "encrypted_access_token" TEXT,
    "encrypted_refresh_token" TEXT,
    "token_expires_at" TIMESTAMPTZ(3),
    "merchant_id" TEXT,
    "last_synced_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "pos_connections_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "pos_connections_store_id_provider_key" ON "pos_connections"("store_id", "provider");
CREATE INDEX "pos_connections_store_id_status_idx" ON "pos_connections"("store_id", "status");

CREATE TABLE "pos_item_matches" (
    "id" TEXT NOT NULL,
    "connection_id" TEXT NOT NULL,
    "external_item_id" TEXT NOT NULL,
    "product_id" TEXT,
    "external_name" TEXT,
    "external_sku" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "pos_item_matches_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "pos_item_matches_connection_id_external_item_id_key" ON "pos_item_matches"("connection_id", "external_item_id");
CREATE INDEX "pos_item_matches_connection_id_product_id_idx" ON "pos_item_matches"("connection_id", "product_id");

CREATE TABLE "pos_sale_imports" (
    "id" TEXT NOT NULL,
    "connection_id" TEXT NOT NULL,
    "external_order_id" TEXT NOT NULL,
    "external_line_id" TEXT NOT NULL,
    "posted_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pos_sale_imports_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "pos_sale_imports_connection_id_external_order_id_external_l_key" ON "pos_sale_imports"("connection_id", "external_order_id", "external_line_id");
CREATE INDEX "pos_sale_imports_connection_id_posted_at_idx" ON "pos_sale_imports"("connection_id", "posted_at");

ALTER TABLE "pos_connections" ADD CONSTRAINT "pos_connections_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "pos_item_matches" ADD CONSTRAINT "pos_item_matches_connection_id_fkey" FOREIGN KEY ("connection_id") REFERENCES "pos_connections"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "pos_item_matches" ADD CONSTRAINT "pos_item_matches_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "pos_sale_imports" ADD CONSTRAINT "pos_sale_imports_connection_id_fkey" FOREIGN KEY ("connection_id") REFERENCES "pos_connections"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Row level security (anon / authenticated revoked; Prisma service role only).

BEGIN;

SET LOCAL lock_timeout = '5s';

ALTER TABLE "public"."pos_connections" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."pos_item_matches" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."pos_sale_imports" ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  api_role text;
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['pos_connections', 'pos_item_matches', 'pos_sale_imports']
  LOOP
    FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated']
    LOOP
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = api_role) THEN
        CONTINUE;
      END IF;
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM %I', tbl, api_role);
    END LOOP;
  END LOOP;
END
$$;

COMMIT;