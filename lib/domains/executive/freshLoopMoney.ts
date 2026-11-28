/**
 * FreshLoop's monthly cost lives on the latest store_settings row.
 * There is no cost column, so an edited amount is a suffix on storeName.
 * No suffix means the default. The visible store name never includes the suffix.
 */

export const DEFAULT_FRESHLOOP_MONTHLY_COST_USD = 180;

const MARK = '\u001ffreshloop-monthly-cost=';

export function decodeStoreSettingName(stored: string): {
  storeName: string;
  monthlyCost: number | null;
} {
  const at = stored.lastIndexOf(MARK);
  if (at < 0) return { storeName: stored, monthlyCost: null };
  const storeName = stored.slice(0, at);
  const raw = stored.slice(at + MARK.length);
  if (!/^\d+(\.\d+)?$/.test(raw)) return { storeName: stored, monthlyCost: null };
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) return { storeName: stored, monthlyCost: null };
  return { storeName, monthlyCost: value };
}

export function encodeStoreSettingName(storeName: string, monthlyCost: number): string {
  const clean = decodeStoreSettingName(storeName).storeName;
  const normalized = Number(monthlyCost.toFixed(2));
  if (!Number.isFinite(normalized) || normalized < 0) return clean;
  if (normalized === DEFAULT_FRESHLOOP_MONTHLY_COST_USD) return clean;
  return `${clean}${MARK}${normalized}`;
}

/** Missing or invalid stored values use the $180 default, so the setting is never blank. */
export function resolveFreshLoopMonthlyCost(stored: number | null | undefined): number {
  if (typeof stored !== 'number' || !Number.isFinite(stored) || stored < 0) {
    return DEFAULT_FRESHLOOP_MONTHLY_COST_USD;
  }
  return Number(stored.toFixed(2));
}

export function parseFreshLoopMonthlyCost(
  value: unknown
): { ok: true; cost: number } | { ok: false; error: string } {
  if (typeof value === 'string' && value.trim() === '') {
    return { ok: false, error: 'Monthly cost must be a non-negative number.' };
  }
  const cost = typeof value === 'number' ? value : typeof value === 'string' ? Number(value.trim()) : Number.NaN;
  if (!Number.isFinite(cost) || cost < 0) {
    return { ok: false, error: 'Monthly cost must be a non-negative number.' };
  }
  return { ok: true, cost: Number(cost.toFixed(2)) };
}

export type MonthlyCostField =
  | { state: 'absent' }
  | { state: 'invalid'; error: string }
  | { state: 'value'; cost: number };

export function monthlyCostField(body: unknown): MonthlyCostField {
  if (!body || typeof body !== 'object' || !('freshLoopMonthlyCostUsd' in body)) {
    return { state: 'absent' };
  }
  const parsed = parseFreshLoopMonthlyCost(
    (body as Record<string, unknown>).freshLoopMonthlyCostUsd
  );
  if (!parsed.ok) return { state: 'invalid', error: parsed.error };
  return { state: 'value', cost: parsed.cost };
}

function sameMoney(left: number, right: number): boolean {
  return Number(left.toFixed(2)) === Number(right.toFixed(2));
}

/** Admins may change the cost. Anyone else may only resubmit the current amount. */
export function decideMonthlyCostEdit(input: {
  role: string;
  stored: number | null;
  field: MonthlyCostField;
}): { ok: true; cost: number } | { ok: false; status: 400 | 403; error: string } {
  if (input.field.state === 'invalid') {
    return { ok: false, status: 400, error: input.field.error };
  }
  const current = resolveFreshLoopMonthlyCost(input.stored);
  if (input.field.state === 'absent' || sameMoney(input.field.cost, current)) {
    return { ok: true, cost: current };
  }
  if (input.role !== 'ADMIN') {
    return {
      ok: false,
      status: 403,
      error: 'Only an admin can change the FreshLoop monthly cost.',
    };
  }
  return { ok: true, cost: input.field.cost };
}

export function monthlySavingsFromPeriod(periodSavings: number, dayCount: number): number | null {
  if (!Number.isFinite(periodSavings) || !Number.isFinite(dayCount) || dayCount <= 0) return null;
  return Number(((periodSavings * 30) / dayCount).toFixed(2));
}

export function paybackTooltip(monthlyCost: number): string {
  const shown = Number.isInteger(monthlyCost) ? String(monthlyCost) : monthlyCost.toFixed(2);
  return `$${shown} FreshLoop cost ÷ monthly savings`;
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
