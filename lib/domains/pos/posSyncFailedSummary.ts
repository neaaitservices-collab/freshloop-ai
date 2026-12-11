export interface PosSyncFailedLine {
  externalOrderId: string;
  externalLineId: string;
  message: string;
}

export function formatPosSyncFailedSummary(failed: PosSyncFailedLine[]): string | null {
  if (failed.length === 0) return null;
  const preview = failed
    .slice(0, 3)
    .map((row) => `${row.externalLineId}: ${row.message}`)
    .join('; ');
  const extra = failed.length > 3 ? ` (+${failed.length - 3} more)` : '';
  return `${failed.length} line(s) failed to post. ${preview}${extra}`;
}