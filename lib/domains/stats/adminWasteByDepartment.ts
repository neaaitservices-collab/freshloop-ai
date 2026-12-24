import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import { volumetricScrapSqlPredicate } from '@/lib/domains/inventory/volumetricScrapLedger';
import { namesMapFromRefs, resolveDepartmentName } from '@/lib/domains/catalog/departmentLabels';
import { departmentBucket, orderedDepartmentTotals } from '@/lib/domains/executive/roiMath';
import type { StoreInstantRange } from '@/lib/domains/stats/storeTime';
import {
  scrapBucketInputsFromSettings,
  scrapTotalsForBucketCount,
  type ScrapBucketInputs,
} from '@/lib/domains/stats/scrapBucketEconomics';
import { fromCents, toCents } from '@/lib/utils/money';
import { findLatestStoreSetting } from '@/lib/domains/stats/storeSettingSelect';
import type { StatsStoreScope } from '@/lib/domains/stores/statsStoreScope';
import { statsStoreSql } from '@/lib/domains/stores/statsStoreScope';

type WasteDeptGroup = {
  department: string;
  kitchen: number;
  discard_cents: number;
  scrap_cents: number;
  fallback_buckets: number;
};

function num(value: unknown): number {
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

async function loadWasteDeptGroups(range: StoreInstantRange, storeScope?: StatsStoreScope): Promise<WasteDeptGroup[]> {
  return prisma.$queryRaw<WasteDeptGroup[]>(Prisma.sql`
    SELECT
      COALESCE(ref.code, p.department::text) AS department,
      CASE
        WHEN ${volumetricScrapSqlPredicate('t')} OR t."From_Location"::text = 'Kitchen_Prep' THEN 1
        ELSE 0
      END AS kitchen,
      COALESCE(SUM(
        CASE
          WHEN ${volumetricScrapSqlPredicate('t')} THEN 0
          WHEN t."Unit_Cost_At_Time" >= 0 THEN
            ROUND(((t."Unit_Cost_At_Time" * 100)::numeric) * ABS(t."Qty_Change"))
          ELSE 0
        END
      ), 0)::float8 AS discard_cents,
      COALESCE(SUM(
        CASE
          WHEN ${volumetricScrapSqlPredicate('t')}
            AND est.dollars IS NOT NULL
            AND est.dollars >= 0
          THEN ROUND((est.dollars * 100)::numeric)
          ELSE 0
        END
      ), 0)::float8 AS scrap_cents,
      COALESCE(SUM(
        CASE
          WHEN ${volumetricScrapSqlPredicate('t')}
            AND (est.dollars IS NULL OR est.dollars < 0)
          THEN buckets.n
          ELSE 0
        END
      ), 0)::float8 AS fallback_buckets
    FROM "Inventory_Transactions" t
    JOIN products p ON p.id = t."Product_ID"
    LEFT JOIN department_refs ref ON ref.id = p.department_id
    LEFT JOIN LATERAL (
      SELECT
        CASE
          WHEN left(btrim(COALESCE(t.notes, '')), 1) = '{'
          THEN (regexp_match(t.notes, '"estimatedDollars"\\s*:\\s*([0-9]+(?:\\.[0-9]+)?)'))[1]::float8
          ELSE NULL
        END AS dollars
    ) est ON true
    LEFT JOIN LATERAL (
      SELECT
        CASE
          WHEN t."scrap_bucket_count" IS NOT NULL AND t."scrap_bucket_count" >= 0 THEN t."scrap_bucket_count"
          WHEN ABS(t."Qty_Change") > 0 THEN ABS(t."Qty_Change")
          WHEN left(btrim(COALESCE(t.notes, '')), 1) = '{'
          THEN COALESCE((regexp_match(t.notes, '"buckets"\\s*:\\s*([0-9]+(?:\\.[0-9]+)?)'))[1]::float8, 0)
          ELSE COALESCE((regexp_match(COALESCE(t.notes, ''), '([0-9]+(?:\\.[0-9]+)?)'))[1]::float8, 0)
        END AS n
    ) buckets ON true
    WHERE t."Transaction_Type" = 'Waste'
      AND t."timestamp" >= ${range.startUtc}
      AND t."timestamp" < ${range.endUtc}
      ${statsStoreSql(storeScope, 't')}
    GROUP BY COALESCE(ref.code, p.department::text), 2
  `);
}

export function foldWasteByDepartment(
  groups: readonly WasteDeptGroup[],
  pricing: ScrapBucketInputs,
  names?: ReadonlyMap<string, string>
): Map<string, { label: string; cents: number }> {
  const byDept = new Map<string, { label: string; cents: number }>();
  for (const group of groups) {
    const bucketDollars = scrapTotalsForBucketCount(num(group.fallback_buckets), pricing).totalDollars;
    const groupCents = num(group.discard_cents) + num(group.scrap_cents) + toCents(bucketDollars);
    if (!(groupCents > 0)) continue;
    const bucket =
      num(group.kitchen) > 0
        ? { id: 'kitchen', label: 'Kitchen' }
        : departmentBucket({
            fromLocation: 'Retail_Floor',
            referenceId: null,
            notes: null,
            department: group.department ?? '',
          });
    const liveLabel = resolveDepartmentName(group.department, names);
    const label = bucket.id === 'kitchen' ? bucket.label : liveLabel || bucket.label;
    const current = byDept.get(bucket.id) ?? { label, cents: 0 };
    current.cents += groupCents;
    byDept.set(bucket.id, current);
  }
  return byDept;
}

export function foldWasteSplitByDepartment(
  groups: readonly WasteDeptGroup[],
  pricing: ScrapBucketInputs,
  names?: ReadonlyMap<string, string>
): Map<string, { label: string; discardCents: number; scrapCents: number; cents: number }> {
  const byDept = new Map<string, { label: string; discardCents: number; scrapCents: number; cents: number }>();
  for (const group of groups) {
    const bucketDollars = scrapTotalsForBucketCount(num(group.fallback_buckets), pricing).totalDollars;
    const discardCents = num(group.discard_cents);
    const scrapCents = num(group.scrap_cents) + toCents(bucketDollars);
    const groupCents = discardCents + scrapCents;
    if (!(groupCents > 0)) continue;
    const bucket =
      num(group.kitchen) > 0
        ? { id: 'kitchen', label: 'Kitchen' }
        : departmentBucket({
            fromLocation: 'Retail_Floor',
            referenceId: null,
            notes: null,
            department: group.department ?? '',
          });
    const liveLabel = resolveDepartmentName(group.department, names);
    const label = bucket.id === 'kitchen' ? bucket.label : liveLabel || bucket.label;
    const current = byDept.get(bucket.id) ?? {
      label,
      discardCents: 0,
      scrapCents: 0,
      cents: 0,
    };
    current.discardCents += discardCents;
    current.scrapCents += scrapCents;
    current.cents += groupCents;
    byDept.set(bucket.id, current);
  }
  return byDept;
}

export async function loadAdminWasteSplitByDepartment(range: StoreInstantRange, storeScope?: StatsStoreScope) {
  const setting = await findLatestStoreSetting(storeScope);
  const pricing = scrapBucketInputsFromSettings({
    scrapBucketVolumeL: setting?.scrapBucketVolumeL ?? 20,
    estimatedWeightPerLiterKg: setting?.estimatedWeightPerLiterKg ?? 0.65,
    defaultScrapCostPerKg: setting?.defaultScrapCostPerKg ?? 3.5,
  });
  const refs = await prisma.departmentRef.findMany({ select: { code: true, name: true } });
  const names = namesMapFromRefs(refs);
  const groups = await loadWasteDeptGroups(range, storeScope);
  const byDept = foldWasteSplitByDepartment(groups, pricing, names);
  const totalsForOrder = new Map(
    [...byDept.entries()].map(([id, entry]) => [id, { label: entry.label, cents: entry.cents }])
  );
  return orderedDepartmentTotals(totalsForOrder)
    .filter((row) => row.amount > 0)
    .map((row) => {
      const split = byDept.get(row.id);
      return {
        id: row.id,
        label: row.label,
        discardDollars: fromCents(split?.discardCents ?? 0),
        scrapDollars: fromCents(split?.scrapCents ?? 0),
        amount: row.amount,
      };
    });
}

export async function loadAdminWasteByDepartment(range: StoreInstantRange, storeScope?: StatsStoreScope) {
  const setting = await findLatestStoreSetting(storeScope);
  const pricing = scrapBucketInputsFromSettings({
    scrapBucketVolumeL: setting?.scrapBucketVolumeL ?? 20,
    estimatedWeightPerLiterKg: setting?.estimatedWeightPerLiterKg ?? 0.65,
    defaultScrapCostPerKg: setting?.defaultScrapCostPerKg ?? 3.5,
  });
  const refs = await prisma.departmentRef.findMany({ select: { code: true, name: true } });
  const names = namesMapFromRefs(refs);
  const groups = await loadWasteDeptGroups(range, storeScope);
  const byDept = foldWasteByDepartment(groups, pricing, names);
  return orderedDepartmentTotals(byDept).filter((row) => row.amount > 0);
}

export async function loadProductionTransfersAtCost(range: StoreInstantRange, storeScope?: StatsStoreScope): Promise<number> {
  const rows = await prisma.$queryRaw<Array<{ cents: number }>>(Prisma.sql`
    SELECT COALESCE(SUM(
      CASE
        WHEN t."Transaction_Type" = 'Rescue'
          AND t."To_Location" = 'Kitchen_Prep'
          AND t."Qty_Change" > 0
          AND t."Unit_Cost_At_Time" > 0
        THEN ROUND((t."Unit_Cost_At_Time" * t."Qty_Change" * 100)::numeric)
        ELSE 0
      END
    ), 0)::float8 AS cents
    FROM "Inventory_Transactions" t
    WHERE t."timestamp" >= ${range.startUtc}
      AND t."timestamp" < ${range.endUtc}
      ${statsStoreSql(storeScope, 't')}
  `);
  return fromCents(num(rows[0]?.cents));
}