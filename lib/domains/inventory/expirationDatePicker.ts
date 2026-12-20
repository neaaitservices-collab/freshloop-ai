import {
  calendarDaysInclusive,
  calendarMonthContaining,
  formatYmd,
  isValidYmd,
  STORE_TIME_ZONE,
  torontoToday,
  torontoWeekdayIndex,
  torontoYmd,
  zonedTimeToUtc,
} from '@/lib/domains/stats/storeTime';

export const EXPIRY_WEEKDAYS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'] as const;
export const EXPIRY_TIME_CAPTION = 'Toronto time (ET)';

export type ExpiryDayCell =
  | { kind: 'empty' }
  | { kind: 'day'; ymd: string; day: number; isToday: boolean; disabled: boolean };

export type ExpiryMonthModel = {
  monthStart: string;
  label: string;
  cells: ExpiryDayCell[];
};

export type FefoLotGraceStatus =
  | { kind: 'set'; daysLeft: number }
  | { kind: 'within_grace'; daysRemaining: number }
  | { kind: 'overdue'; daysOverdue: number };

function monthStartOf(anchorYmd: string): string {
  const anchor = isValidYmd(anchorYmd) ? anchorYmd : torontoToday();
  const [year, month] = anchor.split('-').map(Number);
  return formatYmd(year, month, 1);
}

/** First day of the month `deltaMonths` away from the month that contains `anchorYmd`. */
export function shiftExpiryMonth(anchorYmd: string, deltaMonths: number): string {
  const start = monthStartOf(anchorYmd);
  const [year, month] = start.split('-').map(Number);
  const next = new Date(Date.UTC(year, month - 1 + deltaMonths, 1));
  return formatYmd(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate());
}

export function formatExpiryDisplay(ymd: string): string {
  const day = ymd.trim();
  if (!isValidYmd(day)) return '';
  return new Intl.DateTimeFormat('en-US', {
    timeZone: STORE_TIME_ZONE,
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(zonedTimeToUtc(day, 12, 0, 0));
}

/** A real calendar day on or after the lot's Toronto received date. */
export function isSelectableExpiryDay(ymd: string, minYmd: string): boolean {
  const day = ymd.trim();
  const min = minYmd.trim();
  if (!isValidYmd(day)) return false;
  if (!isValidYmd(min)) return true;
  return day >= min;
}

export function expiryMonthModel(anchorYmd: string, minYmd: string, todayYmd?: string): ExpiryMonthModel {
  const today = todayYmd && isValidYmd(todayYmd) ? todayYmd : torontoToday();
  const monthStart = monthStartOf(anchorYmd);
  const { to } = calendarMonthContaining(monthStart);
  const lastDay = Number(to.slice(8));
  const [year, month] = monthStart.split('-').map(Number);
  const lead = torontoWeekdayIndex(monthStart);
  const cells: ExpiryDayCell[] = [];
  for (let index = 0; index < lead; index += 1) cells.push({ kind: 'empty' });
  for (let day = 1; day <= lastDay; day += 1) {
    const ymd = formatYmd(year, month, day);
    cells.push({
      kind: 'day',
      ymd,
      day,
      isToday: ymd === today,
      disabled: !isSelectableExpiryDay(ymd, minYmd),
    });
  }
  while (cells.length % 7 !== 0) cells.push({ kind: 'empty' });
  const label = new Intl.DateTimeFormat('en-US', {
    timeZone: STORE_TIME_ZONE,
    month: 'long',
    year: 'numeric',
  }).format(zonedTimeToUtc(monthStart, 12, 0, 0));
  return { monthStart, label, cells };
}

function asInstant(value: Date | string): Date | null {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}

export function fefoLotGraceStatus(input: {
  receivedAt: Date | string;
  expirationDate: Date | string | null;
  graceDays: number;
  now?: Date;
}): FefoLotGraceStatus {
  const now = input.now ?? new Date();
  const todayYmd = torontoYmd(now);
  const received = asInstant(input.receivedAt);
  const receivedYmd = received ? torontoYmd(received) : todayYmd;
  const daysSinceReceived = Math.max(0, calendarDaysInclusive(receivedYmd, todayYmd) - 1);
  const expiration = input.expirationDate == null || input.expirationDate === ''
    ? null
    : asInstant(input.expirationDate);
  if (expiration) {
    const daysLeft = calendarDaysInclusive(todayYmd, torontoYmd(expiration)) - 1;
    return { kind: 'set', daysLeft };
  }
  if (daysSinceReceived <= input.graceDays) {
    return { kind: 'within_grace', daysRemaining: input.graceDays - daysSinceReceived };
  }
  return { kind: 'overdue', daysOverdue: daysSinceReceived - input.graceDays };
}
