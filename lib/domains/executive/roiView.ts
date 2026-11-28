import {
  departmentTotals,
  dailyWasteTotals,
  marginForSales,
  NO_PRIOR_PERIOD,
  SALES_TOO_THIN,
  sliceRows,
  sumPeriodWaste,
  wastePctFor,
  type MoneyFigure,
  type PeriodSlice,
  type RoiLot,
  type RoiSaleRow,
  type RoiWasteRow,
} from '@/lib/domains/executive/roiMath';
import { laborDollarsForWeeks, mondaysFallingInPeriod } from '@/lib/domains/executive/laborHours';
import {
  monthlySavingsFromPeriod,
  netMonthlyLabel,
  paybackLabel,
  paybackTooltip,
} from '@/lib/domains/executive/freshLoopMoney';
import { calendarDaysInclusive, formatAdminRangeLabel } from '@/lib/domains/stats/storeTime';
import type { RoiPeriodPreset } from '@/lib/domains/executive/roiPeriod';
import { fromCents, toCents } from '@/lib/utils/money';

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

const WASTE_TOOLTIP =
  'FIFO lot cost for discards, plus the scrap estimate stored on each scrap row.';
const KITCHEN_TOOLTIP =
  'Kitchen prep waste plus scrap buckets. Scrap is not filed under the anchor product department.';

function card(id: string, label: string, value: string, detail: string, tooltip: string): RoiCard {
  return { id, label, value, detail, tooltip };
}

function wasteDrop(
  currentWaste: MoneyFigure,
  priorWaste: MoneyFigure,
  priorActivity: boolean
): MoneyFigure {
  if (!priorActivity) return { ok: false, reason: NO_PRIOR_PERIOD };
  if (!currentWaste.ok) return currentWaste;
  if (!priorWaste.ok) return priorWaste;
  return { ok: true, amount: fromCents(toCents(priorWaste.amount) - toCents(currentWaste.amount)) };
}

export function buildRoiView(input: {
  preset: RoiPeriodPreset;
  current: { from: string; to: string; startUtc: Date; endUtc: Date };
  prior: { from: string; to: string; startUtc: Date; endUtc: Date };
  waste: readonly RoiWasteRow[];
  sales: readonly RoiSaleRow[];
  lots: readonly RoiLot[];
  laborEntries: Readonly<Record<string, number | undefined>>;
  laborRate: number;
  monthlyCost: number;
  /** Store setting. The product default is 2.5. */
  wasteGoalPct: number;
}): RoiView {
  const current = sliceOf(input.current);
  const prior = sliceOf(input.prior);
  const currentWasteRows = sliceRows(input.waste, current);
  const priorWasteRows = sliceRows(input.waste, prior);
  const currentSales = sliceRows(input.sales, current);
  const priorSales = sliceRows(input.sales, prior);
  const currentActivity = currentWasteRows.length + currentSales.length > 0;
  const priorActivity = priorWasteRows.length + priorSales.length > 0;
  const currentWaste = sumPeriodWaste(currentWasteRows, input.lots, currentActivity);
  const priorWaste = sumPeriodWaste(priorWasteRows, input.lots, priorActivity);
  const drop = wasteDrop(currentWaste, priorWaste, priorActivity);

  const weeks = mondaysFallingInPeriod(input.current.from, input.current.to);
  const labor = laborDollarsForWeeks(weeks, input.laborEntries, input.laborRate);
  const anyLaborEntry = weeks.some((week) => {
    const hours = input.laborEntries[week];
    return typeof hours === 'number' && Number.isFinite(hours);
  });

  let saved: MoneyFigure;
  let savedDetail: string;
  const savedTooltip = anyLaborEntry
    ? 'Prior waste dollars minus this period, plus weekly labor hours times the store labor rate.'
    : 'Prior waste dollars minus this period. No labor entries yet, so labor is not added.';
  if (!drop.ok) {
    saved = drop;
    savedDetail = drop.reason;
  } else if (labor.status === 'ok') {
    saved = { ok: true, amount: fromCents(toCents(drop.amount) + toCents(labor.dollars)) };
    savedDetail = `Includes ${money(labor.dollars)} labor (${labor.hours} h × $${input.laborRate.toFixed(2)}).`;
  } else {
    saved = drop;
    savedDetail = anyLaborEntry
      ? `Waste dollars only. ${labor.message}`
      : 'Waste dollars only. No labor entries yet.';
  }

  const dayCount = calendarDaysInclusive(input.current.from, input.current.to);
  const monthlySavings = saved.ok ? monthlySavingsFromPeriod(saved.amount, dayCount) : null;
  const net = netMonthlyLabel(monthlySavings, input.monthlyCost);

  const wastePct = wastePctFor(currentWaste, currentSales);
  const wasteTooltip = `Waste percent is FIFO discard dollars plus stored scrap estimates, divided by sales, compared with the ${input.wasteGoalPct}% goal.`;
  let wasteCard: RoiCard;
  if (!currentWaste.ok) {
    wasteCard = card('waste', 'Waste %', '—', currentWaste.reason, wasteTooltip);
  } else if (wastePct == null) {
    wasteCard = card('waste', 'Waste %', '—', SALES_TOO_THIN, wasteTooltip);
  } else {
    const gap = Number((input.wasteGoalPct - wastePct).toFixed(2));
    const relation =
      gap > 0 ? `${gap.toFixed(1)} pt under goal` : gap < 0 ? `${Math.abs(gap).toFixed(1)} pt over goal` : 'At the goal';
    wasteCard = card('waste', 'Waste %', `${wastePct.toFixed(1)}%`, `Goal ${input.wasteGoalPct}% · ${relation}`, wasteTooltip);
  }

  const margin = marginForSales(currentSales, input.lots);
  const marginTooltip = 'Margin is realized sales minus FIFO lot cost, divided by realized sales.';
  const marginCard: RoiCard = margin.ok
    ? card('margin', 'Margin', `${margin.marginPct.toFixed(1)}%`, `On ${money(margin.revenue)} realized sales.`, marginTooltip)
    : card('margin', 'Margin', '—', margin.reason, marginTooltip);

  const savedCard: RoiCard = saved.ok
    ? card('saved', 'Money saved', money(saved.amount), savedDetail, savedTooltip)
    : card('saved', 'Money saved', '—', savedDetail, savedTooltip);

  const paybackCard = card(
    'payback',
    'Payback',
    paybackLabel(monthlySavings, input.monthlyCost),
    net ?? savedDetail,
    paybackTooltip(input.monthlyCost)
  );

  const trend = dailyWasteTotals(currentWasteRows, input.lots, input.current.from, input.current.to, currentActivity);
  const departments = departmentTotals(currentWasteRows, input.lots, currentActivity);

  return {
    preset: input.preset,
    periodLabel: formatAdminRangeLabel(input.current.from, input.current.to),
    priorLabel: formatAdminRangeLabel(input.prior.from, input.prior.to),
    cards: [savedCard, wasteCard, marginCard, paybackCard],
    trend: trend.ok
      ? {
          ok: true,
          points: trend.points.map((point) => ({ label: point.label, amount: point.amount })),
          tooltip: 'Waste dollars each Toronto day: FIFO discard cost plus stored scrap estimates.',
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
