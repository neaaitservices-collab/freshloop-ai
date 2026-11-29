import {
  defaultScrapPricing,
  indexLots,
  leftOutNote,
  NO_FULL_DAY,
  NO_PRIOR_PERIOD,
  orderedDepartmentTotals,
  salesFigure,
  SALES_TOO_THIN,
  sliceRows,
  trendFromWaste,
  wasteFigure,
  type MoneyFigure,
  type PeriodSalesFigure,
  type PeriodSlice,
  type PeriodWasteFigure,
  type RoiLot,
  type RoiSaleRow,
  type RoiWasteRow,
} from '@/lib/domains/executive/roiMath';
import {
  laborDollarsForWeeks,
  mondaysFallingInPeriod,
  type LaborDollars,
} from '@/lib/domains/executive/laborHours';
import {
  monthlySavingsFromPeriod,
  netMonthlyLabel,
  paybackLabel,
  paybackTooltip,
} from '@/lib/domains/executive/freshLoopMoney';
import { toCents, fromCents } from '@/lib/utils/money';
import { calendarDaysInclusive, formatAdminRangeLabel } from '@/lib/domains/stats/storeTime';
import type { ScrapBucketInputs } from '@/lib/domains/stats/scrapBucketEconomics';
import { computeWastePct, MIN_GROSS_SALES_FOR_WASTE_RATIO } from '@/lib/domains/stats/wasteKpi';
import type { RoiPeriodPreset } from '@/lib/domains/executive/roiPeriod';

export type RoiCard = {
  id: string;
  label: string;
  value: string;
  detail: string;
  tooltip: string;
};

export type RoiView = {
  preset: RoiPeriodPreset;
  periodLabel: string;
  priorLabel: string;
  cards: RoiCard[];
  trend:
    | { ok: true; points: Array<{ label: string; amount: number }>; tooltip: string }
    | { ok: false; reason: string };
  departments:
    | { ok: true; rows: Array<{ id: string; label: string; value: string; tooltip: string }> }
    | { ok: false; reason: string };
  monthlyCost: number;
};

function money(amount: number): string {
  const abs = Math.abs(amount).toFixed(2);
  return amount < 0 ? `−$${abs}` : `$${abs}`;
}

function sliceOf(range: { from: string; to: string; startUtc: Date; endUtc: Date }): PeriodSlice {
  return {
    from: range.from,
    to: range.to,
    startMs: range.startUtc.getTime(),
    endMs: range.endUtc.getTime(),
  };
}

function withNote(detail: string, note: string): string {
  if (!note) return detail;
  return `${detail} ${note}`;
}

const WASTE_TOOLTIP =
  'Discards use the unit cost stored on the waste row. Scrap uses the estimate stored on the row, or the bucket count times current scrap settings. Refunds are not netted.';
const KITCHEN_TOOLTIP =
  'Kitchen prep waste plus scrap buckets. Scrap is not filed under the anchor product department.';
const SAVED_TOOLTIP =
  "Waste percent change applied to this period's sales, plus labor hours saved at the stored rate. Refunds are not netted.";
const MARGIN_TOOLTIP =
  'Margin is realized sales minus the lot cost at the time of the sale, divided by realized sales. Refunds are not netted.';
const TREND_TOOLTIP =
  'Waste dollars each full Toronto day. Discards use the cost stored on the row. Refunds are not netted.';

function card(id: string, label: string, value: string, detail: string, tooltip: string): RoiCard {
  return { id, label, value, detail, tooltip };
}

/**
 * Money saved is the change in waste percent applied to this period's sales.
 * Equal sales make that the same as the dollar drop. Unequal sales do not.
 */
export function savingsFromWasteRate(
  currentWaste: PeriodWasteFigure,
  priorWaste: PeriodWasteFigure,
  currentGross: number,
  priorGross: number,
  priorActivity: boolean
): MoneyFigure {
  if (!priorActivity) return { ok: false, reason: NO_PRIOR_PERIOD };
  if (!currentWaste.ok) return { ok: false, reason: currentWaste.reason };
  if (!priorWaste.ok) return { ok: false, reason: priorWaste.reason };
  if (currentGross < MIN_GROSS_SALES_FOR_WASTE_RATIO || priorGross < MIN_GROSS_SALES_FOR_WASTE_RATIO) {
    return { ok: false, reason: SALES_TOO_THIN };
  }
  const currentRatio = currentWaste.amount <= 0 ? 0 : currentWaste.amount / currentGross;
  const priorRatio = priorWaste.amount <= 0 ? 0 : priorWaste.amount / priorGross;
  const cents = Math.round((priorRatio - currentRatio) * currentGross * 100);
  return { ok: true, amount: fromCents(cents) };
}

export type RoiFigures = {
  preset: RoiPeriodPreset;
  current: { from: string; to: string; startUtc: Date; endUtc: Date };
  prior: { from: string; to: string; startUtc: Date; endUtc: Date };
  currentActivity: boolean;
  priorActivity: boolean;
  currentWaste: PeriodWasteFigure;
  priorWaste: PeriodWasteFigure;
  currentSales: PeriodSalesFigure;
  priorSales: PeriodSalesFigure;
  monthlyCost: number;
  monthlyCostCents?: number | null;
  wasteGoalPct: number;
  laborPeriod?: LaborDollars;
};

function combineWasteAndLabor(waste: MoneyFigure, labor?: LaborDollars): { figure: MoneyFigure; laborNote: string } {
  let laborNote = '';
  if (labor?.status === 'missing') {
    laborNote = labor.message;
  } else if (labor?.status === 'ok' && labor.dollars > 0) {
    laborNote = `Includes $${labor.dollars.toFixed(2)} from ${labor.hours.toFixed(1)} labor hours saved.`;
  }
  if (!waste.ok) return { figure: waste, laborNote };
  if (!labor || labor.status !== 'ok') {
    return { figure: waste, laborNote };
  }
  const cents = toCents(waste.amount) + toCents(labor.dollars);
  return { figure: { ok: true, amount: fromCents(cents) }, laborNote };
}

export function renderRoiView(input: RoiFigures): RoiView {
  const dayCount = calendarDaysInclusive(input.current.from, input.current.to);
  if (dayCount <= 0) {
    const empty = card('saved', 'Money saved', '—', NO_FULL_DAY, SAVED_TOOLTIP);
    return {
      preset: input.preset,
      periodLabel: 'No full Toronto day yet',
      priorLabel: 'No full Toronto day yet',
      cards: [
        empty,
        card('waste', 'Waste %', '—', NO_FULL_DAY, WASTE_TOOLTIP),
        card('margin', 'Margin', '—', NO_FULL_DAY, MARGIN_TOOLTIP),
        card('payback', 'Payback', '—', NO_FULL_DAY, paybackTooltip(input.monthlyCost, input.monthlyCostCents)),
      ],
      trend: { ok: false, reason: NO_FULL_DAY },
      departments: { ok: false, reason: NO_FULL_DAY },
      monthlyCost: input.monthlyCost,
    };
  }

  const wasteOmitted =
    (input.currentWaste.ok ? input.currentWaste.omitted : 0) +
    (input.priorWaste.ok ? input.priorWaste.omitted : 0);
  const wasteNote = leftOutNote(wasteOmitted, 'waste');
  const wasteSaved = savingsFromWasteRate(
    input.currentWaste,
    input.priorWaste,
    input.currentSales.gross,
    input.priorSales.gross,
    input.priorActivity
  );
  const { figure: saved, laborNote } = combineWasteAndLabor(wasteSaved, input.laborPeriod);
  const savedDetail = saved.ok
    ? withNote(
        withNote("Waste percent change applied to this period's sales.", laborNote),
        wasteNote
      )
    : withNote(withNote(saved.reason, laborNote), wasteNote);

  const monthlySavings = saved.ok ? monthlySavingsFromPeriod(saved.amount, dayCount) : null;
  const net = netMonthlyLabel(monthlySavings, input.monthlyCost);

  const wastePct = input.currentWaste.ok
    ? computeWastePct(input.currentWaste.amount, input.currentSales.gross)
    : null;
  const wasteTooltip = `Waste percent divides discard cost and scrap by sales, then compares it with the ${input.wasteGoalPct}% goal. Refunds are not netted.`;
  let wasteCard: RoiCard;
  if (!input.currentWaste.ok) {
    wasteCard = card('waste', 'Waste %', '—', withNote(input.currentWaste.reason, wasteNote), wasteTooltip);
  } else if (wastePct == null) {
    wasteCard = card('waste', 'Waste %', '—', withNote(SALES_TOO_THIN, wasteNote), wasteTooltip);
  } else {
    const gap = Number((input.wasteGoalPct - wastePct).toFixed(2));
    const relation =
      gap > 0 ? `${gap.toFixed(1)} pt under goal` : gap < 0 ? `${Math.abs(gap).toFixed(1)} pt over goal` : 'At the goal';
    wasteCard = card(
      'waste',
      'Waste %',
      `${wastePct.toFixed(1)}%`,
      withNote(`Goal ${input.wasteGoalPct}% · ${relation}`, wasteNote),
      wasteTooltip
    );
  }

  const saleNote = leftOutNote(input.currentSales.omitted, 'sale');
  let marginCard: RoiCard;
  if (input.currentSales.marginRevenue < MIN_GROSS_SALES_FOR_WASTE_RATIO) {
    const reason =
      input.currentSales.omitted > 0 && input.currentSales.marginRevenue === 0
        ? saleNote
        : withNote('Sales are under $100, so margin is not shown.', saleNote);
    marginCard = card('margin', 'Margin', '—', reason, MARGIN_TOOLTIP);
  } else {
    const marginPct = Number(
      (
        ((input.currentSales.marginRevenue - input.currentSales.cogs) / input.currentSales.marginRevenue) *
        100
      ).toFixed(2)
    );
    marginCard = card(
      'margin',
      'Margin',
      `${marginPct.toFixed(1)}%`,
      withNote(`On ${money(input.currentSales.marginRevenue)} realized sales.`, saleNote),
      MARGIN_TOOLTIP
    );
  }

  const savedCard: RoiCard = saved.ok
    ? card('saved', 'Money saved', money(saved.amount), savedDetail, SAVED_TOOLTIP)
    : card('saved', 'Money saved', '—', savedDetail, SAVED_TOOLTIP);

  const paybackCard = card(
    'payback',
    'Payback',
    paybackLabel(monthlySavings, input.monthlyCost),
    net ?? savedDetail,
    paybackTooltip(input.monthlyCost, input.monthlyCostCents)
  );

  const trend = trendFromWaste(input.currentWaste, input.current.from, input.current.to);
  const departments = input.currentWaste.ok
    ? { ok: true as const, rows: orderedDepartmentTotals(input.currentWaste.byDept) }
    : { ok: false as const, reason: input.currentWaste.reason };

  return {
    preset: input.preset,
    periodLabel: formatAdminRangeLabel(input.current.from, input.current.to),
    priorLabel: formatAdminRangeLabel(input.prior.from, input.prior.to),
    cards: [savedCard, wasteCard, marginCard, paybackCard],
    trend: trend.ok
      ? {
          ok: true,
          points: trend.points.map((point) => ({ label: point.label, amount: point.amount })),
          tooltip: TREND_TOOLTIP,
        }
      : { ok: false, reason: trend.reason },
    departments: departments.ok
      ? {
          ok: true,
          rows: departments.rows.map((row) => ({
            id: row.id,
            label: row.label,
            value: money(row.amount),
            tooltip: row.id === 'kitchen' ? KITCHEN_TOOLTIP : WASTE_TOOLTIP,
          })),
        }
      : { ok: false, reason: departments.reason },
    monthlyCost: input.monthlyCost,
  };
}

export function buildRoiView(input: {
  preset: RoiPeriodPreset;
  current: { from: string; to: string; startUtc: Date; endUtc: Date };
  prior: { from: string; to: string; startUtc: Date; endUtc: Date };
  waste: readonly RoiWasteRow[];
  sales: readonly RoiSaleRow[];
  lots: readonly RoiLot[];
  /**
   * Ignored. Weekly labor belongs with the hours migration, not this report.
   * The fields stay so existing callers still typecheck.
   */
  laborEntries?: Readonly<Record<string, number | undefined>>;
  laborRate?: number;
  monthlyCost: number;
  monthlyCostCents?: number | null;
  laborPeriod?: LaborDollars;
  /** Store setting. The product default is 2.5. */
  wasteGoalPct: number;
  scrapPricing?: ScrapBucketInputs;
}): RoiView {
  const current = sliceOf(input.current);
  const prior = sliceOf(input.prior);
  const currentWasteRows = sliceRows(input.waste, current);
  const priorWasteRows = sliceRows(input.waste, prior);
  const currentSalesRows = sliceRows(input.sales, current);
  const priorSalesRows = sliceRows(input.sales, prior);
  const pricing = input.scrapPricing ?? defaultScrapPricing();
  const lots = indexLots(input.lots);
  const currentActivity = currentWasteRows.length + currentSalesRows.length > 0;
  const priorActivity = priorWasteRows.length + priorSalesRows.length > 0;
  const laborPeriod =
    input.laborPeriod ??
    (input.laborEntries && input.laborRate != null
      ? laborDollarsForWeeks(
          mondaysFallingInPeriod(input.current.from, input.current.to),
          input.laborEntries,
          input.laborRate
        )
      : undefined);

  return renderRoiView({
    preset: input.preset,
    current: input.current,
    prior: input.prior,
    monthlyCost: input.monthlyCost,
    monthlyCostCents: input.monthlyCostCents,
    wasteGoalPct: input.wasteGoalPct,
    currentActivity,
    priorActivity,
    currentWaste: wasteFigure(currentWasteRows, pricing, currentActivity),
    priorWaste: wasteFigure(priorWasteRows, pricing, priorActivity),
    currentSales: salesFigure(currentSalesRows, lots),
    priorSales: salesFigure(priorSalesRows, lots),
    laborPeriod,
  });
}
