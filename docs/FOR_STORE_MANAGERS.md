# FreshLoop — Guide for store managers and staff

This guide explains **what the platform is**, **how each role uses it**, and **where owners go for full store control**. Open the app, sign in with your assigned role, and start from your **home screen** (see table below).

---

## What FreshLoop is (in plain language)

FreshLoop is your store’s **control tower for fresh inventory**. It answers:

- What came in on the truck, at what cost, and at what **retail price** after yield?
- What is on the **floor vs. kitchen prep**, and what should we **pull** before it expires?
- What did we **rescue** into prepared food vs. **markdown** vs. **throw away**?
- What do we need to **order** next?
- Are we hitting our **waste target**?

Everything important is tied to an **inventory ledger**: each receive, move, sale, count adjustment, rescue, and waste is a line your team (or Square POS) records. Admin charts and waste KPIs stay aligned with what happened on the floor.

---

## Six roles (live in the product)

| Role (system) | Nav label | Home screen | What they see in navigation |
|---------------|-----------|-------------|-----------------------------|
| **ADMIN** | Admin | `/admin` | Receive, Suppliers, Inventory, Production, Orders, Admin |
| **STORE_MANAGER** | Admin | `/admin` | Same as Admin (dashboard); some actions are Admin-only (see below) |
| **INVENTORY_MANAGER** | Profile | `/inventory` | Receive, Inventory (as **Stock**), Orders, Profile |
| **RECEIVING_CLERK** | Profile | `/receive` | Receive, Inventory (as **Stock**), Profile |
| **FLOOR_STAFF** | Profile | `/inventory/floor` | Floor, Profile |
| **DELI_CHEF** | Profile | `/production` | Production, Profile |

Non-managers see **Profile** instead of **Admin** in the nav (`/profile`). Managers and admins see **Admin** (`/admin`).

**Intentional restrictions (by design):**

- **Receiving post vs. staging** — `RECEIVING_CLERK` can scan invoices, edit yield lines, and save **drafts** in the pending invoice queue. Only **Admin**, **Store manager**, and **Inventory manager** can **post receipts** to the ledger (`canPostReceiving`).
- **Blind physical counts** — During a count, assigned floor/receiving staff only see catalog names and enter counted quantities; the product queue does **not** show on-hand stock or cost. **Expected quantity** (and variance dollars on review) appear only for **Admin**, **Store manager**, and **Inventory manager** (`hideExpected` in the count API).
- **Admin-only store knobs** — Examples: **FEFO expiry grace days**, destructive staff removal, some catalog duplicate dismissals, and ledger stock overrides. Store managers share most operational tools but cannot change those Admin-only settings.
- **Production BOM edits** — Creating or editing recipes/BOMs: **Admin** and **Store manager**. Running batches: **Admin**, **Store manager**, and **Production (DELI_CHEF)**.
- **Suppliers directory** (`/admin/suppliers`) — Navigation shows **Suppliers** only when your role can open that URL (managers). Clerks manage suppliers indirectly through Receive.

---

## Admin guide (owner / platform admin)

Use **Admin → Store settings** (`/admin/settings`) as the control panel. Store managers see most of the same screens; items marked **(Admin only)** require the **ADMIN** role.

### Store settings (`/admin/settings`)

- **Waste goal, pull window**, production labor and scrap defaults, receiving cost guardrails, and related store policy fields.
- **FEFO expiry grace days (Admin only)** — Calendar expiry treats product as “still good” for this many days after the printed date before FEFO pull logic escalates (`fefoExpiryGraceDays` on store settings).
- **Staff roster & wages** — On this page; full user CRUD and setup links live under **Admin → Users** (`/admin/users`).
- **Label settings** — Shown when `NEXT_PUBLIC_FEATURE_LABEL_PRINTING=true`. Tag layout, fields, and store logo for deli label printing.
- **Connect your POS** — Square OAuth connect/disconnect, catalog sync entry points, and webhook-driven sales (see below).
- **Unit catalog** — Shared units for receiving, pricing, and invoice line pickers.

### Unified departments (`/admin/departments`)

- **DepartmentRef** list: permanent `code` plus display **name**. Catalog, receiving, counts, and reports use these names.
- **View**: Admin and store manager. **Edit** (add/rename/activate): **Admin only**.

### Staff onboarding (`/admin/users`)

- Create staff with one of the six roles.
- Send **set-password / setup links** so new hires can sign in without sharing passwords.
- Deactivate accounts; the last active **Admin** cannot be demoted or removed without another owner.

### Catalog & item settings

- Item master on **Inventory** — barcode, department, yield %, pricing, lots/FEFO dates, markdown, moves.
- **Duplicate SKU workflow** — When the catalog flags duplicates: **Keep separate** or **Merge** (managers + inventory manager can merge; some dismissals are **Admin only**).

### Suppliers & price lists (`/admin/suppliers`)

- Supplier directory, contacts, and PDF price list uploads tied to ordering and receive.
- **Saved invoices list** — **Admin → Invoices** (`/admin/invoices`) for posted supplier invoice history.

### Multi-invoice OCR queue (`/receive`)

- Clerks and managers scan vendor invoices (camera or upload). OCR drafts land in the **pending queue** until a user with **post** permission confirms and posts to the ledger.
- **Admin invoices** view is for reconciling what was already received.

### Square POS — catalog import, webhooks, reconciliation (`/admin/settings` → Connect your POS)

- **Bulk catalog import** from Square into FreshLoop SKUs (admin flow).
- **Webhook sales sync** — `POST /api/pos/webhook` and Square’s signed webhook ingest sales into the ledger as **POS_Sale** rows (idempotent on `externalRef`). Negative stock can be allowed for POS paths when needed.
- **Scheduled sync** — Cron job can backfill when Square is connected.
- Waste % denominator uses recognized POS + floor sale revenue from the ledger.

### Dated & fiscal physical counts (`/inventory/counts`)

1. **Request** — Manager creates a **dated** or **fiscal** count (department scope, optional `assignedStaffIds`).
2. **Start / resume** — Opens a **DRAFT** session; assignees count blind (no expected qty in the clerk UI).
3. **Submit** — Assignees (or inventory managers) submit lines.
4. **Send back for recount** — Manager returns a **submitted** session to draft for specific lines.
5. **Approve** — Inventory manager / store manager / admin approves; ledger adjusts stock to counted quantities. Fiscal requests track completion per department rules.

### Recipes, BOM, production & AP/EP trim yield (`/production`)

- **Recipes/BOM** — Ingredients with optional **`RecipeBOM.yieldPctOverride`** per line.
- **Catalog trim** — **`Product.yieldPct`** on each ingredient (AP → EP). Batch costing **grosses up** AP purchase quantity when yield &lt; 100% so true EP cost hits the batch.
- **Execute batch** — Consumes **Kitchen_Prep**, receives finished goods into **Deli_Grab_N_Go** with full batch cost (AP quantity grosses up when yield is below 100%).
- **Labels** — Print deli tags when label printing feature flag is on.

### FEFO lots & expiry

- Receive and item settings capture lot/expiry dates; floor views and pull logic respect **FEFO** ordering plus the store’s **expiry grace days** (admin setting).

### Markdowns & waste

- Markdown events adjust shelf price and record revenue impact.
- Discrete waste uses **unit cost at time**; volumetric scrap buckets use store scrap economics when enabled.

### Admin stats & exports (`/admin`, `/admin/executive`)

- **Today / period** waste KPIs, recovery, and department views.
- **PDF / CSV report actions** on admin stats for owner reviews.

---

## Onboarding & daily workflow by role

### ADMIN — First login → Day 1 → Ongoing

**First login:** Open `/admin`. Complete your profile. Go to **Admin → Store settings** — set waste goal, pull window, labor/scrap defaults, and **FEFO grace days**. Connect **Square** if used. Turn on label printing env flag if you print tags.

**Day 1:** Create **departments**, **unit catalog**, and **staff** users with correct roles; send setup links. Import or verify **Square catalog**. Walk Receive → Inventory → Production with the GM.

**Daily / weekly:** Review **Admin** KPIs; approve exceptions; clear **pending vendor credits**; run or approve **counts**; tune pars on **Orders**; export stats for leadership. Own duplicate-SKU merges and admin-only settings.

---

### STORE_MANAGER — First login → Day 1 → Ongoing

**First login:** Land on `/admin`. Open **Store settings** (non-admin fields) and **Users** if roster access is needed.

**Day 1:** Train receiving on scan + post split; assign **inventory manager** if someone posts without you. Set pull policy to match the store.

**Daily / weekly:** Same rhythm as admin operationally—**Today** dashboard, **Operations on the floor** via Inventory moves and Production, **Orders**, count **approve/recount**, supplier invoice review. Cannot change admin-only grace days or platform overrides.

---

### INVENTORY_MANAGER — First login → Day 1 → Ongoing

**First login:** Home is `/inventory` (**Stock** in nav). Confirm you can **post receiving** and open **Orders**.

**Day 1:** Pair with receiving: clerk stages scans, you **post** receipts. Learn blind **counts** for your departments.

**Daily / weekly:** Post or audit receives; maintain stock levels and transfers on **Inventory**; run **buy list** on Orders; lead count **submit/approve**; merge catalog duplicates when flagged.

---

### RECEIVING_CLERK — First login → Day 1 → Ongoing

**First login:** Home is `/receive`. Finish profile under **Profile**.

**Day 1:** Practice invoice scan, yield cards, and saving **drafts** without posting. Know who on your team has **post** permission.

**Daily:** Scan each delivery; fix lines and supplier; leave drafts or hand off for **inventory manager / manager** to **post**. Use **Stock** to verify what landed. Enter **counts** when assigned (blind).

---

### FLOOR_STAFF — First login → Day 1 → Ongoing

**First login:** Home is `/inventory/floor` (**Floor** in nav).

**Day 1:** Learn pull banners, transfers to kitchen prep, and markdown/rescue paths your store uses.

**Daily:** Work the floor list; transfer short-dated product; log volumetric scrap if your store uses it; complete assigned **physical counts** (no expected qty shown). Profile for schedule/contact.

---

### DELI_CHEF (Production) — First login → Day 1 → Ongoing

**First login:** Home is `/production`.

**Day 1:** Open recipes/BOMs managers created; run a test batch; print a label if enabled.

**Daily:** Execute batches from **Kitchen_Prep**; log scrap buckets; use Recipe Fusion suggestions as ideas (managers approve menu fit). No full **Inventory** nav—production-focused.

---

## Core screens everyone should know

### Receive (`/receive`)

Scan or enter the invoice, set **yield**, unit, and floor price. **Post** writes the ledger (manager/inventory manager). **Not received** → vendor credit disposition; **Remove** drops bad lines.

### Inventory (`/inventory`) and Floor (`/inventory/floor`)

Managers see master inventory; floor staff see a simplified floor view. Transfers move stock between ledger locations (e.g. floor ↔ kitchen prep).

### Production (`/production`)

Kitchen hub: recipes, BOM batches, labels, fusion ideas, scrap tools—not legacy `/kitchen`.

### Orders (`/orders`)

Par-based buy list for managers and inventory managers.

### Admin dashboard (`/admin`)

Managers only: KPIs, charts, executive views, links into settings and invoices.

---

## AI features (what to expect)

| Feature | Staff use | Manager oversight |
|---------|-----------|-------------------|
| **Invoice scan** | Clerk photographs invoice | Verify odd lines; post or reject drafts |
| **Voice** | Production / floor tooling where enabled | Sample for accuracy |
| **Recipe fusion** | Production generates ideas | Approve items that fit labor and equipment |

AI drafts data; **people confirm** before ledger writes.

---

## Glossary

| Term | Meaning |
|------|---------|
| **Ledger** | History of all inventory movements and costs |
| **Yield** | % of purchase weight that is sellable (AP/EP trim at receive and in BOM) |
| **Pull window** | Days before expiration when floor must act |
| **Rescue** | Using product in kitchen/prepared rather than discarding |
| **Disposition** | Not received / removed line on receive, with optional vendor credit |
| **Blind count** | Counter does not see system on-hand or expected qty while counting |
| **FEFO** | First-expired, first-out lot picking with optional grace days |

---

## Where to learn more

- **[Executive summary](./EXECUTIVE_SUMMARY.md)** — one-page overview for owners and investors.
- **[ERP workflows](./ERP_WORKFLOWS.md)** — technical flow from receive to POS sale.
- **[Developer guide](./FOR_DEVELOPERS.md)** — for IT or integrators.

---

## Quick URL reference

| Screen | Path |
|--------|------|
| Admin dashboard | `/admin` |
| Executive stats | `/admin/executive` |
| Store settings | `/admin/settings` |
| Users & setup links | `/admin/users` |
| Departments | `/admin/departments` |
| Suppliers | `/admin/suppliers` |
| Invoice archive | `/admin/invoices` |
| Receive | `/receive` |
| Full inventory | `/inventory` |
| Floor | `/inventory/floor` |
| Physical counts | `/inventory/counts` |
| Production | `/production` |
| Orders | `/orders` |
| Profile (non-managers) | `/profile` |

Legacy paths **`/operations`** and **`/kitchen`** are not used; production lives at **`/production`**.