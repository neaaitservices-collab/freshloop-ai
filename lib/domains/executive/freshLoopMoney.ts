/** Typed default until store_settings has a monthly-cost column. The page does not edit it. */
export const DEFAULT_FRESHLOOP_MONTHLY_COST_USD = 180;

export function monthlySavingsFromPeriod(periodSavings: number, dayCount: number): number | null {
  if (!Number.isFinite(periodSavings) || !Number.isFinite(dayCount) || dayCount <= 0) return null;
  return Number(((periodSavings * 30) / dayCount).toFixed(2));
}

export function paybackTooltip(monthlyCost: number): string {
  const shown = Number.isInteger(monthlyCost) ? String(monthlyCost) : monthlyCost.toFixed(2);
  const name =
    monthlyCost === DEFAULT_FRESHLOOP_MONTHLY_COST_USD ? 'default FreshLoop cost' : 'FreshLoop cost';
  return `$${shown} ${name} ÷ monthly savings`;
}

/** Months, plus days when the result is under one 30-day month. Dash when savings are not positive. */
export function paybackLabel(monthlySavings: number | null, monthlyCost: number): string {
  if (monthlySavings == null || !Number.isFinite(monthlySavings) || monthlySavings <= 0) return '—';
  if (!Number.isFinite(monthlyCost) || monthlyCost < 0) return '—';
  const months = monthlyCost / monthlySavings;
  if (!Number.isFinite(months)) return '—';
  const monthText = `${months.toFixed(1)} months`;
  if (months < 1) {
    const days = Math.round(months * 30);
    return `${monthText} (${days} days)`;
  }
  return monthText;
}

export function netMonthlyLabel(monthlySavings: number | null, monthlyCost: number): string | null {
  if (monthlySavings == null || !Number.isFinite(monthlySavings) || !Number.isFinite(monthlyCost)) {
    return null;
  }
  const net = Number((monthlySavings - monthlyCost).toFixed(2));
  const abs = Math.abs(net).toFixed(2);
  return net < 0 ? `Net −$${abs}/mo` : `Net $${abs}/mo`;
}
