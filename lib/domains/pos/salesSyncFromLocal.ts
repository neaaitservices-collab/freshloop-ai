import { STORE_TIME_ZONE, torontoYmd, zonedParts, zonedTimeToUtc } from '@/lib/domains/stats/storeTime';

/** `datetime-local` value (no timezone) for a UTC instant in the store zone. */
export function salesSyncFromToDatetimeLocal(isoUtc: string | Date): string {
  const date = isoUtc instanceof Date ? isoUtc : new Date(isoUtc);
  const parts = zonedParts(date, STORE_TIME_ZONE);
  const month = String(parts.month).padStart(2, '0');
  const day = String(parts.day).padStart(2, '0');
  const hour = String(parts.hour).padStart(2, '0');
  const minute = String(parts.minute).padStart(2, '0');
  return `${parts.year}-${month}-${day}T${hour}:${minute}`;
}

/** Parse a `datetime-local` string as America/Toronto wall time → UTC ISO. */
export function datetimeLocalToSalesSyncFromIso(localValue: string): string {
  const trimmed = localValue.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(trimmed);
  if (!match) {
    throw new Error('Sync start date must use YYYY-MM-DDTHH:mm format.');
  }
  const ymd = `${match[1]}-${match[2]}-${match[3]}`;
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const utc = zonedTimeToUtc(ymd, hour, minute, 0, STORE_TIME_ZONE);
  const roundTripYmd = torontoYmd(utc, STORE_TIME_ZONE);
  if (roundTripYmd !== ymd) {
    throw new Error('Sync start date is invalid for the store timezone.');
  }
  return utc.toISOString();
}

/** Round-trip: UTC ISO → local input → same UTC instant. */
export function roundTripSalesSyncFromIso(isoUtc: string): string {
  return datetimeLocalToSalesSyncFromIso(salesSyncFromToDatetimeLocal(isoUtc));
}