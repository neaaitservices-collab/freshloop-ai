# FreshLoop ERP — Connected workflows

End-to-end flow from dock to dollars, aligned with live routes and APIs on `main`.

## 1. Receive → ledger (`/receive`)

### Staging vs. posting

| Step | Who | What |
|------|-----|------|
| Scan / OCR preview | Receiving roles + managers | `POST /api/invoice-ocr` without commit — lines stay draft |
| Pending queue | Clerk | Drafts in `/api/receiving-invoices/pending-drafts` until posted |
| Post to stock | Admin, store manager, inventory manager | `POST /api/receiving-logs` (or batch) → `postReceipt()` |

`RECEIVING_CLERK` cannot commit OCR directly to stock; managers use `canPostReceiving` on commit paths.

### Posted receipt

1. Configure **pack size**, **split**, **margin**, **yield %**, shelf price on the yield card.
2. `postReceipt()` writes:
   - `Product.yieldPct`, costing, `retailPrice` as applicable
   - `InventoryTransaction` **Receive**: `External_Vendor` → `Retail_Floor` (and lot/FEFO fields when captured)
3. Receiver staff id comes from the session — never from the client body.

**Formula (case costing):** `unit cost = case cost ÷ (pack size ÷ split factor)` — aligned with spreadsheet inventory pricing.

**Dispositions:** `NOT_RECEIVED` / pending vendor credit and `REMOVED` lines do not change on-hand.

## 2. Floor → kitchen prep / waste / markdown

- **Moves:** `POST /api/inventory/move` → `moveRetailStock` between ledger locations.
- **Rescue / waste** from floor: same move API with waste/rescue transaction types and FIFO lot consumption rules.
- **Markdown:** shelf price change + `MarkdownEvent`.
- **Volumetric scrap:** `POST /api/inventory/volumetric-scrap` → `Waste` with bucket economics in notes.

## 3. FEFO lots & expiry grace

- Lots carry expiry dates on receive/item settings.
- Pull/FEFO ordering uses lot dates; store setting **`fefoExpiryGraceDays`** (admin) extends calendar expiry before escalated pull treatment.

## 4. Production (`/production`) — BOM, AP/EP trim yield

1. **Recipe / BOM** — `POST /api/recipes` (ingredients, labor, packaging). Per-line **`yieldPctOverride`** optional; else ingredient **`Product.yieldPct`** applies.
2. **True EP costing** — Manufacturing grosses up AP quantity when yield is below 100% so batch cost reflects trim loss.
3. **Execute batch** — `POST /api/manufacturing` with client `operation_id` (idempotent):
   - Consumes ingredients from `Kitchen_Prep` (FIFO lots; `allowShort` only in manufacturing)
   - Receives finished goods into **`Deli_Grab_N_Go`** with full batch cost
   - Sets `Product.isManufactured = true` on output

Legacy **`/kitchen`** redirects mentally to **`/production`**; there is no separate kitchen ledger path.

## 5. Sales — Square POS (primary) and floor override

### Square catalog & sync

- **OAuth connect** — Admin settings → Square; tokens stored for the store.
- **Bulk catalog create** — `POST /api/admin/pos/catalog/bulk-create` maps Square items into FreshLoop products.
- **Webhook** — `POST /api/pos/webhook` (Bearer `POS_WEBHOOK_SECRET`) and Square-native `POST /api/webhooks/pos/square` ingest line items.
- **Cron** — `GET /api/cron/pos-sync` backfills when connected.

Ingestion writes **POS_Sale** ledger rows; idempotency key **`externalRef`**. POS paths may allow negative stock; manual floor sales do not.

### Manual floor sale (exception path)

- `POST /api/sales` still exists for authenticated staff testing or edge corrections — not the main production POS path.

### Bundles

- Bundle SKUs can explode via POS webhook payload or dedicated bundle sale helpers (**POS_Sale** explode).

## 6. Physical counts — dated & fiscal (`/inventory/counts`)

1. **Count request** — Manager creates dated or fiscal scope; optional **`assignedStaffIds`**.
2. **Start** — `POST /api/count-requests/[id]/start` opens a **DRAFT** session.
3. **Blind entry** — Assignees fetch `/api/count-sessions/[id]/products` (catalog only, no stock/cost). Session detail hides **`expectedQtyAtCount`** unless `canManageInventory`.
4. **Submit** — Assignees or inventory managers submit draft lines.
5. **Send back** — Manager patches session to reopen submitted counts for recount.
6. **Approve** — `approveCountSession` posts ledger adjustments to match counted qty; fiscal requests track department completion rules.

## 7. Waste KPI & admin stats (`/admin`)

- **Waste %** ≈ `(discard $ + volumetric scrap $) ÷ gross sales $`
- Gross sales = sum of realized revenue on **Sale** + **POS_Sale** ledger rows (not re-valued from current retail).
- **Store settings** — waste target, scrap bucket, default labor rate (`StoreSetting.defaultLaborRatePerHour`) for recipes without explicit labor.

## API quick reference

| Step | API |
|------|-----|
| Invoice OCR preview | `POST /api/invoice-ocr` |
| Post receipt | `POST /api/receiving-logs` |
| Pending OCR drafts | `GET /api/receiving-invoices/pending-drafts` |
| Stock levels | Pages + `getStockLevels()` |
| Move / waste | `POST /api/inventory/move` |
| Create BOM | `POST /api/recipes` |
| Run batch | `POST /api/manufacturing` |
| POS webhook sale | `POST /api/pos/webhook` |
| Square webhook | `POST /api/webhooks/pos/square` |
| Count request | `POST /api/count-requests` |
| Waste KPI | `GET /api/admin/stats` (and dashboard bundles) |

## Local data setup

```bash
npx prisma migrate deploy
npm run db:seed
```

Use loopback CI Postgres for tests (`freshloop_ci` on port 5434) per project test guardrails.
