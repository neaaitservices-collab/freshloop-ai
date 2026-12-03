import type { RoleName } from '@/lib/utils/roles';
import { fromCents, multiplyMoney, toCents } from '@/lib/utils/money';
import { addCalendarDays, formatBucketLabel, isValidYmd, torontoWeekdayIndex } from '@/lib/domains/stats/storeTime';

const LABOR_EDITORS: ReadonlySet<RoleName> = new Set(['ADMIN', 'STORE_MANAGER']);

export function laborHoursEditAllowed(role: RoleName): boolean {
  return LABOR_EDITORS.has(role);
}

/** Blank is not zero. Zero is a real entry. Negatives are rejected. */
export function parseLaborHours(
  value: unknown
): { ok: true; hours: number } | { ok: false; error: string } {
  if (typeof value === 'string' && value.trim() === '') {
    return { ok: false, error: 'Hours must be a non-negative number.' };
  }
  const hours =
    typeof value === 'number' ? value : typeof value === 'string' ? Number(value.trim()) : Number.NaN;
  if (!Number.isFinite(hours) || hours < 0) {
    return { ok: false, error: 'Hours must be a non-negative number.' };
  }
  return { ok: true, hours: Number(hours.toFixed(2)) };
}

/** Null when `ymd` is a Monday on the America/Toronto calendar. */
export function laborWeekStartError(ymd: string): string | null {
  if (!isValidYmd(ymd)) return 'Week start must be a Toronto date (YYYY-MM-DD).';
  if (torontoWeekdayIndex(ymd) !== 1) return 'Labor weeks start on Monday (Toronto).';
  return null;
}

/** Monday of the America/Toronto week that contains `ymd`. */
export function mondayWeekStart(ymd: string): string {
  const sundayBased = torontoWeekdayIndex(ymd);
  const sinceMonday = sundayBased === 0 ? 6 : sundayBased - 1;
  return addCalendarDays(ymd, -sinceMonday);
}

/**
 * Mondays that fall inside the inclusive Toronto dates.
 * A week is counted when its Monday is in the period, so adjacent periods do not share it.
 */
export function mondaysFallingInPeriod(from: string, to: string): string[] {
  const mondays: string[] = [];
  let monday = mondayWeekStart(from);
  if (monday < from) monday = addCalendarDays(monday, 7);
  while (monday <= to) {
    mondays.push(monday);
    monday = addCalendarDays(monday, 7);
  }
  return mondays;
}

export type LaborWeekEntry = {
  weekStart: string;
  hoursSaved: number;
  hourlyRateCents: number;
};

export type LaborDollars =
  | { status: 'ok'; hours: number; dollars: number }
  | { status: 'missing'; missingWeeks: string[]; message: string };

/** Dollars for ROI use each row's stored hourly_rate_cents. */
export function laborDollarsForPeriod(
  weeks: readonly string[],
  entries: ReadonlyMap<string, LaborWeekEntry>
): LaborDollars {
  if (weeks.length === 0) {
    return { status: 'ok', hours: 0, dollars: 0 };
  }
  const missingWeeks = weeks.filter((week) => !entries.has(week));
  if (missingWeeks.length > 0) {
    const labels = missingWeeks.map((week) => formatBucketLabel(week)).join(', ');
    const noun = missingWeeks.length === 1 ? 'week' : 'weeks';
    return {
      status: 'missing',
      missingWeeks,
      message: `No hours entered for ${missingWeeks.length} ${noun} in this period (${labels}).`,
    };
  }
  let hours = 0;
  let cents = 0;
  for (const week of weeks) {
    const row = entries.get(week);
    if (!row) continue;
    const weekHours = row.hoursSaved;
    hours += weekHours;
    cents += toCents(multiplyMoney(fromCents(row.hourlyRateCents), weekHours));
  }
  return { status: 'ok', hours: Number(hours.toFixed(2)), dollars: fromCents(cents) };
}

/** @deprecated Test helper — prefer laborDollarsForPeriod with stored rate cents. */
export function laborDollarsForWeeks(
  weeks: readonly string[],
  entries: Readonly<Record<string, number | undefined>>,
  hourlyRate: number
): LaborDollars {
  const map = new Map<string, LaborWeekEntry>();
  for (const week of weeks) {
    const hours = entries[week];
    if (typeof hours === 'number' && Number.isFinite(hours) && hours >= 0) {
      map.set(week, {
        weekStart: week,
        hoursSaved: hours,
        hourlyRateCents: toCents(hourlyRate),
      });
    }
  }
  return laborDollarsForPeriod(weeks, map);
}