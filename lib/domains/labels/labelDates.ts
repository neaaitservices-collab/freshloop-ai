import { addCalendarDays, STORE_TIME_ZONE } from '@/lib/domains/stats/storeTime';

export function packedDateToronto(now = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: STORE_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const year = parts.find((p) => p.type === 'year')?.value ?? '1970';
  const month = parts.find((p) => p.type === 'month')?.value ?? '01';
  const day = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${year}-${month}-${day}`;
}

export function bestBeforeToronto(packedYmd: string, shelfDays = 3): string {
  return addCalendarDays(packedYmd, shelfDays);
}