-- Original received quantity and unit on a receipt line. Existing rows stay null.
ALTER TABLE "invoice_line_items" ADD COLUMN IF NOT EXISTS "received_qty_original" DECIMAL(14, 4);
ALTER TABLE "invoice_line_items" ADD COLUMN IF NOT EXISTS "received_unit_original" VARCHAR(16);
