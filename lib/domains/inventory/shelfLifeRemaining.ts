import type { EffectiveShelfLifeSettings } from '@/lib/domains/inventory/effectiveShelfLifeSettings';
import { normalizeRotationMode } from '@/lib/domains/inventory/rotationMode';
import {
  addCalendarDays,
  calendarDaysInclusive,
  torontoToday,
  torontoYmd,
} from '@/lib/domains/stats/storeTime';

export type ShelfLifeRowInput = {
  rotationMode: string | null | undefined;
  shelfLifeDays: number | null | undefined;
  shelfLifeSetAt: Date | string | null | undefined;
  oldestOpenLotReceivedAt: Date | string | null | undefined;
  earliestOpenLotExpiration: Date | string | null | undefined;
  onHand: number;
  hasOpenLots?: boolean;
};

function parseDate(value: Date | string | null | undefined): Date | null {
  if (value === null || value === undefined) return null;
  const parsed = value instanceof Date ? value : new Date(value);
  return Number.isFinite(parsed.getTime()) ? parsed : null;
}

export function torontoCalendarDaysLeft(lastGoodDayYmd: string, now = new Date()): number {
  const today = torontoToday(now);
  if (lastGoodDayYmd < today) {
    const ago = calendarDaysInclusive(lastGoodDayYmd, today) - 1;
    return -ago;
  }
  return calendarDaysInclusive(today, lastGoodDayYmd);
}

export function computeShelfLifeDaysLeft(
  input: ShelfLifeRowInput,
  now = new Date(),
  effective?: Pick<EffectiveShelfLifeSettings, 'rotationMode' | 'shelfLifeDays' | 'shelfLifeSource'>
): number | null {
  const mode = effective?.rotationMode ?? normalizeRotationMode(input.rotationMode);
  const shelfFromEffective = effective?.shelfLifeDays;
  const shelfUnset = effective ? effective.shelfLifeSource === 'unset' : !input.shelfLifeSetAt;
  const shelf =
    shelfFromEffective !== undefined && shelfFromEffective !== null
      ? shelfFromEffective
      : input.shelfLifeDays && input.shelfLifeDays > 0
        ? input.shelfLifeDays
        : 7;
  const onHand = input.onHand;
  if (onHand <= 0 && input.hasOpenLots === false) return null;

  if (mode === 'EXPIRATION_DATE') {
    const exp = parseDate(input.earliestOpenLotExpiration);
    if (!exp) return null;
    return torontoCalendarDaysLeft(torontoYmd(exp), now);
  }

  if (shelfUnset) return null;
  const received = parseDate(input.oldestOpenLotReceivedAt);
  if (!received) return null;
  const lastGood = addCalendarDays(torontoYmd(received), shelf - 1);
  return torontoCalendarDaysLeft(lastGood, now);
}

export type ShelfLifeDisplay = {
  text: string;
  muted: boolean;
  inPullWindow: boolean;
  daysLeft: number | null;
};

function formatShortTorontoDate(ymd: string): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  return new Intl.DateTimeFormat('en-CA', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(date);
}

export function formatShelfLifeDisplay(input: {
  row: ShelfLifeRowInput;
  pullDays: number;
  now?: Date;
  effective?: EffectiveShelfLifeSettings;
}): ShelfLifeDisplay {
  const effective = input.effective;
  const mode = effective?.rotationMode ?? normalizeRotationMode(input.row.rotationMode);
  const shelfSource = effective?.shelfLifeSource;
  const shelf =
    effective?.shelfLifeDays ??
    (input.row.shelfLifeDays && input.row.shelfLifeDays > 0 ? input.row.shelfLifeDays : 7);
  const onHand = input.row.onHand;
  const hasOpen =
    input.row.hasOpenLots ??
    (onHand > 0 || Boolean(parseDate(input.row.oldestOpenLotReceivedAt)));

  if (!hasOpen || onHand <= 0) {
    return { text: '—', muted: true, inPullWindow: false, daysLeft: null };
  }

  const fifoUnset =
    mode === 'FRESHNESS_WINDOW' &&
    (shelfSource === 'unset' || (!effective && !input.row.shelfLifeSetAt));
  if (fifoUnset) {
    return { text: 'Set shelf life', muted: true, inPullWindow: false, daysLeft: null };
  }

  if (mode === 'EXPIRATION_DATE' && !parseDate(input.row.earliestOpenLotExpiration)) {
    return { text: 'Add expiry date', muted: true, inPullWindow: false, daysLeft: null };
  }

  const daysLeft = computeShelfLifeDaysLeft(input.row, input.now, effective);
  if (daysLeft === null) {
    return { text: '—', muted: true, inPullWindow: false, daysLeft: null };
  }

  const inPullWindow = daysLeft <= input.pullDays;
  if (daysLeft < 0) {
    const ago = Math.abs(daysLeft);
    return {
      text: `Expired ${ago}d ago`,
      muted: false,
      inPullWindow: true,
      daysLeft,
    };
  }

  if (mode === 'EXPIRATION_DATE') {
    const exp = parseDate(input.row.earliestOpenLotExpiration)!;
    const expLabel = formatShortTorontoDate(torontoYmd(exp));
    return {
      text: `${daysLeft}d left (exp ${expLabel})`,
      muted: false,
      inPullWindow,
      daysLeft,
    };
  }

  return {
    text: `${daysLeft}d left (of ${shelf}d)`,
    muted: false,
    inPullWindow,
    daysLeft,
  };
}