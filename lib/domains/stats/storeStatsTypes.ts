import type { NetSalesBreakdown } from '@/lib/domains/stats/netSalesBreakdown';
import type { StatsItemBreakdown } from '@/lib/domains/stats/statsItemBreakdowns';

export interface RescueSlice {
  name: string;
  units: number;
}

export interface RevenueDay {
  label: string;
  lost: number;
  recovered: number;
}

/** One calendar day of floor rescue vs discard (ledger-backed). */
export interface RescueOutcomeDay {
  label: string;
  /** Retail $ sent to kitchen (Rescue → Kitchen_Prep). */
  recoveredUsd: number;
  /** Retail $ lost to floor waste (excludes volumetric scrap). */
  lostUsd: number;
  rescueUnits: number;
  discardUnits: number;
}

export interface DepartmentAlert {
  department: string;
  /** Stable department code used to open a prefiltered order. Display stays in `department`. */
  code?: string;
  low: number;
  expiring: number;
}

/** Scorecard figures for one Day / Week / Month range. Inventory value is not included. */
export interface DepartmentWasteRow {
  id: string;
  label: string;
  dollars: number;
}

export interface DepartmentStatsRow {
  id: string;
  label: string;
  sales: number;
  marginSales: number;
  cogs: number;
  discardDollars: number;
  scrapDollars: number;
}

export interface AdminPeriodFigures {
  rescuedValue: number;
  lostValue: number;
  scrapDollars: number;
  scrapBuckets: number;
  /** Null when the window has no priced Sale or POS_Sale rows. Zero is a real total. */
  sales: number | null;
  /** Rescue → Kitchen_Prep at unit cost in this range. */
  productionTransfersAtCost: number;
  /** Department waste totals for the selected range; scrap $ is folded into Kitchen. */
  wasteByDepartment: DepartmentWasteRow[];
  marginPct: number | null;
  marginSales: number;
  /** Approved-count shortage $ (COUNT_LOSS at unit cost) for sessions approved in this range. Null when the query failed. */
  countLossDollars: number | null;
  /** Approved-count overage $ (COUNT_GAIN at unit cost) for sessions approved in this range. Null when the query failed. */
  countGainDollars: number | null;
  /** Per-department sales, margin, and waste split. Undefined = older payload; null = loader failed. */
  statsByDepartment?: DepartmentStatsRow[] | null;
  /** Net sales split by department and item for the same range. Undefined = older payload; null = loader failed. */
  netSalesBreakdown?: NetSalesBreakdown | null;
  cogsByItem?: StatsItemBreakdown | null;
  knownWasteByItem?: StatsItemBreakdown | null;
  countVarianceByItem?: StatsItemBreakdown | null;
  inventoryByItem?: StatsItemBreakdown | null;
}

export interface StoreStats {
  rescuedValue: number;
  /** 30-day retail $ lost to floor discard (excludes volumetric scrap). */
  lostValue: number;
  expiringWithin48h: number;
  inventoryValue: number;
  wasteReductionPct: number | null;
  wastePct: number | null;
  /** Discard COGS + volumetric scrap $ (ledger numerator). Null until the waste KPI is loaded. */
  totalWasteValue: number | null;
  /** POS / sale revenue denominator for waste %. Null until the waste KPI is loaded. */
  grossSalesRevenue: number | null;
  targetWastePct: number;
  /** Store setting: days-to-expiry window used for the pulls count. */
  pullSensitivityDays: number;
  pulls: number;
  /** In-stock SKUs strictly under par. Matches the orders "below par" count. */
  lowCount: number;
  /** Empty shelf on the same catalog. Not included in lowCount. */
  outOfStockCount: number;
  /** Vendor credits / invoice dispositions awaiting manager review. Null when the query failed. */
  pendingApprovalsCount: number | null;
  /** COUNT_LOSS dollars since the latest approved physical count. Null when the query failed. */
  unexplainedLossLastCount: number | null;
  rescueVsDiscard: RescueSlice[];
  revenueDays: RevenueDay[];
  /** Last 7 days — single source for rescue/discard chart (units + retail $). */
  outcomeDays: RescueOutcomeDay[];
  departmentAlerts: DepartmentAlert[];
  /** Toronto dates for the production-transfer chart. Null keeps the default 7-day window. */
  transferRangeLabel: string | null;
  /** Range shown on the rescued, lost, and rescue-rate cards. */
  cardRangeLabel: string;
}
