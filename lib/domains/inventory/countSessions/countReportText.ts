import type { CountReportSummary } from '@/lib/domains/inventory/countSessions/countReportSummary';
import type { CountReviewLine } from '@/lib/domains/inventory/countSessions/countVariance';
import { formatCurrency, formatUnits } from '@/lib/domains/receiving/yieldPricing';

const TORONTO = 'America/Toronto';

export function formatCountDepartmentLabel(value: string | null | undefined): string | null {
  if (!value) return null;
  return value
    .split('_')
    .map((part) => part.charAt(0) + part.slice(1).toLowerCase())
    .join(' ');
}

export function countReportDateLabel(iso: string | null): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: TORONTO,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

export function countReportDateTimeLabel(iso: string | null): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: TORONTO,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: 'numeric',
    minute: '2-digit',
  }).format(date);
}

export function countReportSubject(input: {
  departmentLabel: string | null;
  scopeLabel: string | null;
  isoDate: string;
}): string {
  const scope = input.departmentLabel ?? input.scopeLabel ?? 'Store';
  const date = input.isoDate || countReportDateLabel(new Date().toISOString());
  return `Physical Count Report - ${scope} - ${date}`;
}

export function countReportHeaderLines(input: {
  storeName: string | null;
  departmentLabel: string | null;
  scopeLabel: string | null;
  status: string;
  submittedAt: string | null;
  approvedAt: string | null;
}): string[] {
  const lines: string[] = [];
  if (input.storeName?.trim()) lines.push(input.storeName.trim());
  lines.push('Physical Count Report');
  const scope = input.departmentLabel ?? input.scopeLabel;
  if (scope) lines.push(scope);
  lines.push(`Status: ${input.status}`);
  const submitted = countReportDateLabel(input.submittedAt);
  if (submitted) lines.push(`Submitted: ${submitted}`);
  const approved = countReportDateLabel(input.approvedAt);
  if (approved) lines.push(`Approved: ${approved}`);
  lines.push('');
  return lines;
}

function signedUnits(value: number | null): string {
  if (value == null) return '-';
  if (value > 0) return `+${formatUnits(value)}`;
  return formatUnits(value);
}

function signedMoney(value: number | null): string {
  if (value == null) return '-';
  if (value > 0) return `+${formatCurrency(value)}`;
  return formatCurrency(value);
}

export function countReportSummaryLine(summary: CountReportSummary): string {
  const loss =
    summary.lossDollars === 0
      ? formatCurrency(0)
      : formatCurrency(-Math.abs(summary.lossDollars));
  const gain =
    summary.gainDollars > 0
      ? `+${formatCurrency(summary.gainDollars)}`
      : formatCurrency(summary.gainDollars);
  const net =
    summary.netDollars > 0
      ? `+${formatCurrency(summary.netDollars)}`
      : formatCurrency(summary.netDollars);
  return `Loss: ${loss} | Gain: ${gain} | Net: ${net}`;
}

export function countReportLineEntry(line: CountReviewLine): string {
  const onHand = line.pendingVendorCredit
    ? 'pending credit'
    : line.expectedQtyAtCount == null
      ? 'no expected qty'
      : formatUnits(line.expectedQtyAtCount);
  const counted = `${formatUnits(line.countedQty)} ${line.unit}`;
  const deltaUnits = line.pendingVendorCredit ? '-' : signedUnits(line.varianceUnits);
  const deltaDollars = line.pendingVendorCredit ? '-' : signedMoney(line.varianceDollars);
  return `${line.productName} | counted ${counted} | on hand ${onHand} | ${deltaUnits} units | ${deltaDollars}`;
}