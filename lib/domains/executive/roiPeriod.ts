import {
  addCalendarDays,
  calendarDaysInclusive,
  formatYmd,
  torontoRange,
  torontoToday,
  zonedTimeToUtc,
  type StoreInstantRange,
} from '@/lib/domains/stats/storeTime';

/**
 * Half-open America/Toronto bounds for completed store days.
 * The current Toronto day is still open, so 30-day, 90-day, and month-to-date
 * windows all end on the previous Toronto date. The prior window is the same
 * number of full days. Bounds use the Toronto clock, so a 23-hour or 25-hour
 * daylight-saving day stays on its calendar date.
 */

export const ROI_PERIOD_PRESETS = ['30d', '90d', 'mtd'] as const;
export type RoiPeriodPreset = (typeof ROI_PERIOD_PRESETS)[number];

export function parseRoiPeriod(value: string | string[] | null | undefined): RoiPeriodPreset {
  const raw = Array.isArray(value) ? value[0] : value;
  if (raw === '30d' || raw === '90d' || raw === 'mtd') return raw;
  return '30d';
}

export function priorEqualRange(range: StoreInstantRange): StoreInstantRange {
  const days = calendarDaysInclusive(range.from, range.to);
  if (days <= 0) {
    return {
      from: range.from,
      to: range.to,
      startUtc: range.startUtc,
      endUtc: range.endUtc,
    };
  }
  const to = addCalendarDays(range.from, -1);
  const from = addCalendarDays(to, -(days - 1));
  return torontoRange(from, to);
}

/** Last Toronto date that has already ended. The store's current day is excluded. */
export function lastFullTorontoDay(now = new Date()): string {
  return addCalendarDays(torontoToday(now), -1);
}

function emptyMonth(monthStart: string): StoreInstantRange {
  const start = zonedTimeToUtc(monthStart, 0, 0, 0);
  return {
    from: monthStart,
    to: addCalendarDays(monthStart, -1),
    startUtc: start,
    endUtc: start,
  };
}

export function roiPeriodRange(
  preset: RoiPeriodPreset,
  now = new Date()
): {
  preset: RoiPeriodPreset;
  current: StoreInstantRange;
  prior: StoreInstantRange;
  dayCount: number;
} {
  const endDay = lastFullTorontoDay(now);
  if (preset === 'mtd') {
    const [year, month] = torontoToday(now).split('-').map(Number);
    const monthStart = formatYmd(year, month, 1);
    if (endDay < monthStart) {
      const current = emptyMonth(monthStart);
      return { preset, current, prior: priorEqualRange(current), dayCount: 0 };
    }
    const current = torontoRange(monthStart, endDay);
    return {
      preset,
      current,
      prior: priorEqualRange(current),
      dayCount: calendarDaysInclusive(monthStart, endDay),
    };
  }
  const days = preset === '90d' ? 90 : 30;
  const from = addCalendarDays(endDay, -(days - 1));
  const current = torontoRange(from, endDay);
  return {
    preset,
    current,
    prior: priorEqualRange(current),
    dayCount: days,
  };
}
