-- Idempotent AUTO price-change rows per supplier + product + invoice (or per-row when no invoice).

CREATE UNIQUE INDEX "supplier_activities_auto_price_change_idempotency_key"
ON "supplier_activities" ("supplier_id", "product_id", COALESCE("vendor_invoice_id", "id"))
WHERE "type" = 'PRICE_CHANGE' AND "source" = 'AUTO' AND "product_id" IS NOT NULL AND "note" IS NULL;