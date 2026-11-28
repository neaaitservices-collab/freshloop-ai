import {
  addCalendarDays,
  calendarDaysInclusive,
  last30StoreDays,
  presetRange,
  torontoRange,
  type StoreInstantRange,
} from '@/lib/domains/stats/storeTime';

/**
 * Half-open America/Toronto bounds.
 * 30-day windows match last30StoreDays + torontoRange, the same pair the
 * dashboard waste window uses. Month-to-date uses presetRange('mtd').
 * kpiLookbackRange is not used: it anchors on the server's local midnight.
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
  const to = addCalendarDays(range.from, -1);
  const from = addCalendarDays(to, -(days - 1));
  return torontoRange(from, to);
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
  const bounds =
    preset === 'mtd' ? presetRange('mtd', now) : last30StoreDays(now, preset === '90d' ? 90 : 30);
  const current = torontoRange(bounds.from, bounds.to);
  return {
    preset,
    current,
    prior: priorEqualRange(current),
    dayCount: calendarDaysInclusive(bounds.from, bounds.to),
  };
}
