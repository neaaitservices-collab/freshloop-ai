export const POS_SYNC_LOOKBACK_MS = 72 * 3600 * 1000;
export const POS_INITIAL_SYNC_WINDOW_MS = 30 * 86400000;

export function computeSyncSince(input: {
  lastSyncedAt: Date | null;
  now: Date;
  lookbackMs?: number;
  initialWindowMs?: number;
}): Date {
  const lookbackMs = input.lookbackMs ?? POS_SYNC_LOOKBACK_MS;
  const initialWindowMs = input.initialWindowMs ?? POS_INITIAL_SYNC_WINDOW_MS;
  if (input.lastSyncedAt) {
    return new Date(input.lastSyncedAt.getTime() - lookbackMs);
  }
  return new Date(input.now.getTime() - initialWindowMs);
}