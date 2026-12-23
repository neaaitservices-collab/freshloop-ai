# FreshLoop — Executive summary (one page)

## Problem

Independent fresh grocers lose margin twice: **shrink** (product that never sells before it spoils) and **firefighting** (staff moving product without a shared picture of cost, yield, or rescue options). Spreadsheets and POS alone rarely answer: *What should we pull today? What did we waste in dollars? Did receiving match the invoice?*

## Solution

**FreshLoop** is a store operations platform that ties **receiving → floor inventory → kitchen rescue → POS sales → reordering** to a single **inventory ledger**. Every receive, transfer, rescue, sale, count adjustment, and waste event is recorded with location, cost, and staff context so managers see **units at risk**, **revenue impact**, and **what worked** (markdown vs. cook vs. discard).

## Who it serves

| Stakeholder | Outcome |
|-------------|---------|
| **Owner / GM (Admin)** | Full platform control, Square connect, stats exports, waste vs. target, audit trail |
| **Store manager** | Admin dashboard, counts, orders, receiving post, staff roster (with Admin on sensitive settings) |
| **Inventory manager** | Stock control, receiving post, orders, count approve |
| **Receiving** | Invoice scan and staging; managers post to ledger |
| **Floor** | Blind counts, floor transfers, pull workflow |
| **Production (deli chef)** | BOM batches, labels, scrap capture |

## How the store runs on FreshLoop (daily loop)

1. **Receive** — OCR or manual entry; managers/inventory managers **post** yield and floor price to the ledger; shorts become vendor credits.
2. **Floor** — FEFO-aware pull; move stock to kitchen prep or markdown before discard.
3. **Production** — Execute BOM batches with AP/EP trim yield costing into grab-and-go.
4. **POS** — **Square** catalog import and **webhook sales sync** feed the same ledger as waste KPI denominator.
5. **Counts** — Dated and fiscal blind counts with manager approve.
6. **Orders** — Replenish from par and on-hand gaps.
7. **Admin** — KPIs, charts, PDF/CSV exports.

## Differentiators

- **Ledger-first inventory** — Full movement history across receiving, storage, floor, kitchen prep, deli, and waste.
- **Yield at receive and in BOM** — Retail unit economics and true EP manufacturing cost when trim matters.
- **AI where hands are busy** — Invoice OCR and voice assist; humans confirm ledger writes.
- **Six-role RBAC** — Each role gets a focused home screen and nav (Admin, store manager, inventory manager, receiving, floor, production).

## Technology (brief)

Modern web app (Next.js 16, PostgreSQL, Prisma). **Google Gemini** powers OCR, voice parsing, and recipe generation. Edge **`proxy.ts`** enforces login; per-page guards enforce role. Deployed as a single application with in-app API routes—suitable for one store or a small chain with per-store databases.

## Metrics the platform is built to improve

- **Waste units and waste %** vs. store target  
- **Revenue lost / recovered** (full price vs. markdown vs. rescue sale)  
- **Receiving accuracy** (pending vendor credits, invoice archive)  
- **Prepared foods margin** on manufactured SKUs  
- **Count variance** dollars after blind fiscal/dated counts  

## Status & roadmap direction

Core flows—receive (with OCR queue), inventory transfers, floor view, production BOM with trim yield, Square POS sync, multi-role RBAC, blind counts, admin stats—are live. Fully automated markdown optimization and chain-wide rollups are natural extensions on the same ledger and product model.

## Contact / next step

Pilot with one store: connect **Square**, train all **six roles**, and review **Admin → Today** KPIs after two weeks against baseline shrink.
