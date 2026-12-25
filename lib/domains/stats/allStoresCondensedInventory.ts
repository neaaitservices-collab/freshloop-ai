import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import { departmentLabel } from '@/lib/domains/inventory/inventoryCatalog';
import {
  DEFAULT_PAR_CASES,
  resolveParCases,
  stockFromPar,
} from '@/lib/domains/inventory/parLevel';
import {
  effectivePullDays,
  inShortDatedTransferQueue,
  normalizePullSensitivityDays,
  type PullSensitivityDays,
} from '@/lib/domains/inventory/pullSensitivity';
import { computeShelfLifeDaysLeft } from '@/lib/domains/inventory/shelfLifeRemaining';
import { normalizeRotationMode, type RotationMode } from '@/lib/domains/inventory/rotationMode';
import { findLatestStoreSetting } from '@/lib/domains/stats/storeSettingSelect';
import { getDefaultStoreId } from '@/lib/domains/stores/activeStore';

export type AllStoresInventoryCell = {
  onHand: number;
  low: boolean;
  expiring: boolean;
};

export type AllStoresCondensedInventoryRow = {
  productId: string;
  name: string;
  department: string;
  supplier: string | null;
  origin: string | null;
  cells: Record<string, AllStoresInventoryCell>;
  total: number;
  anyLow: boolean;
  anyExpiring: boolean;
};

export type AllStoresCondensedInventoryFilters = {
  department?: string | null;
  status?: 'all' | 'low' | 'expiring';
  search?: string | null;
};

export type AllStoresCondensedInventoryResult = {
  stores: { id: string; name: string }[];
  rows: AllStoresCondensedInventoryRow[];
};

type StockRow = {
  productId: string;
  name: string;
  department: string;
  supplier: string | null;
  origin: string | null;
  storeBucket: string;
  rawOnHand: number;
  casePackSize: number | null;
  parCases: number | null;
  isManufactured: boolean;
  rotationMode: string;
  shelfLifeDays: number | null;
  shelfLifeSetAt: Date | null;
  pullSensitivityDays: number | null;
};

type LotRow = {
  productId: string;
  storeBucket: string;
  earliestExpiration: Date | null;
  oldestReceived: Date | null;
};

function cellExpiring(input: {
  onHand: number;
  rotationMode: RotationMode;
  shelfLifeDays: number | null;
  shelfLifeSetAt: Date | null;
  pullSensitivityDays: number | null;
  storePullDays: PullSensitivityDays;
  earliestExpiration: Date | null;
  oldestReceived: Date | null;
  now: Date;
}): boolean {
  if (input.onHand <= 0) return false;
  const daysLeft = computeShelfLifeDaysLeft(
    {
      rotationMode: input.rotationMode,
      shelfLifeDays: input.shelfLifeDays,
      shelfLifeSetAt: input.shelfLifeSetAt,
      earliestOpenLotExpiration: input.earliestExpiration,
      oldestOpenLotReceivedAt: input.oldestReceived,
      onHand: input.onHand,
      hasOpenLots: Boolean(input.oldestReceived || input.earliestExpiration),
    },
    input.now
  );
  if (daysLeft == null || !Number.isFinite(daysLeft)) return false;
  const pull = effectivePullDays(input.pullSensitivityDays, input.storePullDays);
  return inShortDatedTransferQueue(daysLeft, pull);
}

function matchesSearch(
  row: Pick<AllStoresCondensedInventoryRow, 'name'> & {
    supplier: string | null;
    origin: string | null;
  },
  query: string
): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  if (row.name.toLowerCase().includes(q)) return true;
  if (row.supplier?.toLowerCase().includes(q)) return true;
  if (row.origin?.toLowerCase().includes(q)) return true;
  return false;
}

export async function loadAllStoresCondensedInventory(
  filters: AllStoresCondensedInventoryFilters = {},
  now = new Date()
): Promise<AllStoresCondensedInventoryResult> {
  const stores = await prisma.store.findMany({
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true, name: true },
  });
  const defaultStoreId = (await getDefaultStoreId(prisma)) ?? stores[0]?.id ?? '__default__';

  const [stockRows, lotRows, setting] = await Promise.all([
    prisma.$queryRaw<StockRow[]>(Prisma.sql`
      SELECT
        p.id AS "productId",
        p.name,
        p.department::text AS department,
        p.supplier,
        p.origin,
        COALESCE(t."store_id", ${defaultStoreId}) AS "storeBucket",
        COALESCE(SUM(
          CASE
            WHEN t."To_Location" = 'Retail_Floor'::"InventoryLocation" AND t."Qty_Change" > 0 THEN t."Qty_Change"
            WHEN t."From_Location" = 'Retail_Floor'::"InventoryLocation" AND t."Qty_Change" < 0 THEN t."Qty_Change"
            ELSE 0
          END
        ), 0)::float8 AS "rawOnHand",
        p."casePackSize",
        p."parCases",
        p."isManufactured",
        p.rotation_mode::text AS "rotationMode",
        p."shelfLifeDays",
        p.shelf_life_set_at AS "shelfLifeSetAt",
        p."pull_sensitivity_days" AS "pullSensitivityDays"
      FROM products p
      LEFT JOIN "Inventory_Transactions" t ON t."Product_ID" = p.id
      WHERE p."catalogActive" = true AND p.merged_into_id IS NULL
      GROUP BY p.id, "storeBucket"
    `),
    prisma.$queryRaw<LotRow[]>(Prisma.sql`
      SELECT
        l.product_id AS "productId",
        COALESCE(l.store_id, ${defaultStoreId}) AS "storeBucket",
        MIN(l.expiration_date) AS "earliestExpiration",
        MIN(l.received_at) AS "oldestReceived"
      FROM inventory_lots l
      WHERE l.qty_remaining > 0
      GROUP BY l.product_id, "storeBucket"
    `),
    findLatestStoreSetting(),
  ]);

  const defaultParCases = setting?.defaultParCases ?? DEFAULT_PAR_CASES;
  const storePullDays = normalizePullSensitivityDays(setting?.pullSensitivityDays);

  const lotByKey = new Map<string, LotRow>();
  for (const lot of lotRows) {
    lotByKey.set(`${lot.productId}:${lot.storeBucket}`, lot);
  }

  type ProductAcc = {
    productId: string;
    name: string;
    department: string;
    supplier: string | null;
    origin: string | null;
    casePackSize: number | null;
    parCases: number | null;
    isManufactured: boolean;
    rotationMode: RotationMode;
    shelfLifeDays: number | null;
    shelfLifeSetAt: Date | null;
    pullSensitivityDays: number | null;
    cells: Record<string, AllStoresInventoryCell>;
  };

  const products = new Map<string, ProductAcc>();

  for (const row of stockRows) {
    const onHand = Math.max(0, Number(row.rawOnHand) || 0);
    let acc = products.get(row.productId);
    if (!acc) {
      acc = {
        productId: row.productId,
        name: row.name,
        department: departmentLabel(row.department),
        supplier: row.supplier,
        origin: row.origin,
        casePackSize: row.casePackSize,
        parCases: row.parCases,
        isManufactured: row.isManufactured === true,
        rotationMode: normalizeRotationMode(row.rotationMode),
        shelfLifeDays: row.shelfLifeDays,
        shelfLifeSetAt: row.shelfLifeSetAt,
        pullSensitivityDays: row.pullSensitivityDays,
        cells: {},
      };
      products.set(row.productId, acc);
    }
    const casePack = acc.casePackSize && acc.casePackSize > 0 ? acc.casePackSize : 1;
    const parCases = resolveParCases(acc.parCases, defaultParCases);
    const parRated = stockFromPar({
      onHand,
      casePackSize: casePack,
      unitCost: 0,
      parCases,
    });
    const low = acc.isManufactured ? false : parRated.low;
    const lot = lotByKey.get(`${row.productId}:${row.storeBucket}`);
    const expiring = cellExpiring({
      onHand,
      rotationMode: acc.rotationMode,
      shelfLifeDays: acc.shelfLifeDays,
      shelfLifeSetAt: acc.shelfLifeSetAt,
      pullSensitivityDays: acc.pullSensitivityDays,
      storePullDays,
      earliestExpiration: lot?.earliestExpiration ?? null,
      oldestReceived: lot?.oldestReceived ?? null,
      now,
    });
    acc.cells[row.storeBucket] = { onHand, low, expiring };
  }

  const storeIds = new Set(stores.map((s) => s.id));
  const status = filters.status ?? 'all';
  const departmentFilter = filters.department?.trim() || null;
  const search = filters.search ?? null;

  const rows: AllStoresCondensedInventoryRow[] = [];
  for (const acc of products.values()) {
    let total = 0;
    let anyLow = false;
    let anyExpiring = false;
    const cells: Record<string, AllStoresInventoryCell> = {};
    for (const store of stores) {
      const cell = acc.cells[store.id] ?? { onHand: 0, low: false, expiring: false };
      cells[store.id] = cell;
      total += cell.onHand;
      if (cell.low) anyLow = true;
      if (cell.expiring) anyExpiring = true;
    }
    for (const key of Object.keys(acc.cells)) {
      if (!storeIds.has(key) && acc.cells[key].onHand > 0) {
        total += acc.cells[key].onHand;
      }
    }
    total = Number(total.toFixed(2));
    if (total <= 0) continue;

    const out: AllStoresCondensedInventoryRow = {
      productId: acc.productId,
      name: acc.name,
      department: acc.department,
      supplier: acc.supplier,
      origin: acc.origin,
      cells,
      total,
      anyLow,
      anyExpiring,
    };

    if (departmentFilter && departmentFilter !== 'all' && acc.department !== departmentFilter) {
      continue;
    }
    if (status === 'low' && !anyLow) continue;
    if (status === 'expiring' && !anyExpiring) continue;
    if (search && !matchesSearch({ ...out, supplier: acc.supplier, origin: acc.origin }, search)) {
      continue;
    }
    rows.push(out);
  }

  rows.sort((a, b) => a.name.localeCompare(b.name));

  return { stores, rows };
}