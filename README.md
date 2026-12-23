# FreshLoop 🍃
> **Yield Management & Recipe Rescue Platform for Independent Fresh Grocers**

FreshLoop helps independent fresh grocers eliminate inventory shrinkage and maximize gross margins by cross-matching short-dated produce, dairy, bakery, and pantry stock into high-margin prepared deli foods.

---

## For developers

**Architecture:** Next.js 16 App Router monolith on Node.js 24 — UI in `app/` + `components/features/*`, business logic in **`lib/domains/*`**, PostgreSQL via **Prisma**. Floor stock, rescue, and waste KPIs come only from the **`InventoryTransaction` ledger** (`lib/domains/inventory/ledger.ts`, `stock.ts`). Inventory, Production, Receive, and Admin render an empty store as zeros and empty lists—no demo fill-ins.

**Start here:**

- **[Developer guide](./docs/FOR_DEVELOPERS.md)** — stack, routes, **API table**, domain modules, schema, extension patterns  
- **[Project structure](./docs/PROJECT_STRUCTURE.md)** — folder conventions  
- **[Store managers & roles](./docs/FOR_STORE_MANAGERS.md)** — six-role onboarding and daily workflows  
- **[ERP workflows](./docs/ERP_WORKFLOWS.md)** — receive → POS → production  

**Quick map**

| Concern | Location |
|---------|----------|
| Ledger writes | `lib/domains/inventory/ledger.ts` |
| Stock levels / receive post | `lib/domains/inventory/stock.ts` |
| Yield & receiving | `lib/domains/receiving/*` |
| Route handlers | `app/api/**/route.ts` |
| Staff auth | Auth.js — `proxy.ts` (edge login gate), `lib/auth/pageAccess.ts` (role RBAC), `components/auth/RoleProvider.tsx` |
| Waste % | Ledger waste $ ÷ recognized `Sale` / `POS_Sale` revenue (`wasteKpiFromLedgerTotals`) |

After changes: `npm run build`. Client refresh hook: `freshloop-inventory-updated` event.

**Other docs:** [Deployment (Vercel + Postgres)](./docs/DEPLOYMENT.md) · [Executive summary](./docs/EXECUTIVE_SUMMARY.md)

---

## 🛠️ Technical Stack
- **Runtime**: Node.js 24 (`.nvmrc` / `engines`)
- **Framework & Frontend**: Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS v4, Lucide React icons
- **Database & ORM**: PostgreSQL with Prisma ORM
- **AI Engine**: Google Gemini via `@google/generative-ai` SDK

---

## ✨ Key Features & Capabilities

### 1. Vendor Invoice OCR & multi-invoice queue (`/receive`, `/api/invoice-ocr`)
- Image uploads of vendor delivery receipts; Gemini structured JSON for lines, costs, and departments.
- **Pending draft queue** for clerks; **post to ledger** restricted to admin, store manager, and inventory manager.

### 2. Six-role RBAC & role homes
- **ADMIN** / **STORE_MANAGER** → `/admin` · **INVENTORY_MANAGER** → `/inventory` · **RECEIVING_CLERK** → `/receive` · **FLOOR_STAFF** → `/inventory/floor` · **DELI_CHEF** → `/production`
- Nav labels: Admin, Store manager, Inventory manager, Receiving, Floor, Production (`lib/utils/roles.ts`).

### 3. Inventory, FEFO lots & physical counts
- Ledger locations (floor, prep, storage, waste, deli) with FIFO/FEFO lot tracking and admin **expiry grace days**.
- **Dated & fiscal blind counts** at `/inventory/counts` — assignees count without expected qty; managers approve variances to the ledger.

### 4. Square POS sync
- OAuth connect, **bulk catalog import**, webhook sale ingest (`/api/pos/webhook`, Square webhook), optional cron backfill; sales feed waste KPI denominator.

### 5. Production, BOM & AP/EP trim yield (`/production`)
- Recipes with per-line `yieldPctOverride` and catalog `Product.yieldPct`; manufacturing batch executes true EP costing and receives into **Deli_Grab_N_Go**.

### 6. Recipe Fusion Engine (`/api/recipe-fusion`)
- Cross-matches short-dated items across departments; suggests prepared foods with target retail, batch cost, and margin estimates for chef review.

---

## 🚀 Getting Started

### 1. Clone & Install Dependencies
```bash
cd freshloop-ai
npm install
```

### 2. Environment Variables Setup
Copy `.env.example` to `.env.local`:
```bash
cp .env.example .env.local
```

Fill at minimum: `DATABASE_URL`, `DIRECT_URL`, `AUTH_SECRET`, `GEMINI_API_KEY`, `NEXTAUTH_URL`, `NEXT_PUBLIC_SITE_URL`.

**Remote Postgres (e.g. hosted pooler):**

| Variable | Purpose |
|----------|---------|
| `DATABASE_URL` | **Transaction pooler** — port **6543**, append `?pgbouncer=true` when required |
| `DIRECT_URL` | **Direct session** — port **5432** (for `prisma migrate deploy` / `migrate dev`) |

For local Postgres, both URLs can point at the same database (CI tests use `postgresql://ci:ci@127.0.0.1:5434/freshloop_ci`).

Generate session secret:
```bash
openssl rand -base64 32
```

### 3. Database Setup & Migration
```bash
npx prisma migrate dev    # local development
# Production: npm run db:push:prod   → prisma migrate deploy (manual; see docs/DEPLOYMENT.md)
# Never run db:seed:prod or set FRESHLOOP_ALLOW_DEMO_SEED=1 against production.
```

Full Vercel checklist: **[docs/DEPLOYMENT.md](./docs/DEPLOYMENT.md)**. Production migrations are `workflow_dispatch` only; Vercel auto-deploys `main`.

### 4. Run Development Server
```bash
npm run dev
```
Open [http://localhost:3000](http://localhost:3000) in your browser.

---

## Directory structure

See **[docs/PROJECT_STRUCTURE.md](./docs/PROJECT_STRUCTURE.md)** for the current layout:

- `app/` — routes and API handlers only  
- `components/ui`, `components/layout`, `components/features/*` — UI by domain  
- `lib/domains/*` — ledger, receiving, stats, AI. Stock and waste reads and writes go through `InventoryTransaction`  
- `types/`, `hooks/`, `prisma/`
