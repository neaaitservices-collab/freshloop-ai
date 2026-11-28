import type { RoleName } from '@/lib/utils/roles';
import { addCalendarDays, formatBucketLabel, torontoWeekdayIndex } from '@/lib/domains/stats/storeTime';

/**
 * Hours are entered for a Monday–Sunday week. store_settings cannot hold one
 * row per week: findLatestStoreSetting() treats the newest row as the whole
 * settings document, and there is no key or hours column. Persistence needs:
 *
 * model StoreLaborWeek {
 *   id          String   @id @default(uuid())
 *   storeId     String   @map("store_id")
 *   store       Store    @relation(fields: [storeId], references: [id], onDelete: Cascade)
 *   weekStart   DateTime @db.Date @map("week_start") // Monday, America/Toronto
 *   hoursSaved  Float    @map("hours_saved") // non-negative; no row means no data, not zero
 *   updatedById String?  @map("updated_by")
 *   updatedAt   DateTime @updatedAt
 *   @@unique([storeId, weekStart])
 *   @@map("store_labor_weeks")
 * }
 *
 * Store also needs laborWeeks StoreLaborWeek[]. The same pending migration adds
 * store_settings.freshloop_monthly_cost_cents INTEGER NULL. Until that lands,
 * payback uses DEFAULT_FRESHLOOP_MONTHLY_COST_USD. This file does not write rows.
 */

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
  const hours = typeof value === 'number' ? value : typeof value === 'string' ? Number(value.trim()) : Number.NaN;
  if (!Number.isFinite(hours) || hours < 0) {
    return { ok: false, error: 'Hours must be a non-negative number.' };
  }
  return { ok: true, hours: Number(hours.toFixed(2)) };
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

export type LaborDollars =
  | { status: 'ok'; hours: number; dollars: number }
  | { status: 'missing'; missingWeeks: string[]; message: string };

export function laborDollarsForWeeks(
  weeks: readonly string[],
  entries: Readonly<Record<string, number | undefined>>,
  hourlyRate: number
): LaborDollars {
  if (!Number.isFinite(hourlyRate) || hourlyRate < 0) {
    return { status: 'missing', missingWeeks: [...weeks], message: 'Store labor rate is missing.' };
  }
  if (weeks.length === 0) {
    return {
      status: 'missing',
      missingWeeks: [],
      message: 'No week in this period starts on a Monday, so labor hours are not included.',
    };
  }
  const missingWeeks = weeks.filter((week) => {
    const hours = entries[week];
    return !(typeof hours === 'number' && Number.isFinite(hours) && hours >= 0);
  });
  if (missingWeeks.length > 0) {
    const labels = missingWeeks.map((week) => formatBucketLabel(week)).join(', ');
    const noun = missingWeeks.length === 1 ? 'week' : 'weeks';
    return {
      status: 'missing',
      missingWeeks,
      message: `No hours entered for ${missingWeeks.length} ${noun} in this period (${labels}).`,
    };
  }
  const hours = Number(weeks.reduce((sum, week) => sum + (entries[week] ?? 0), 0).toFixed(2));
  const dollars = Number((hours * hourlyRate).toFixed(2));
  return { status: 'ok', hours, dollars };
}
