import type { CountRequestScope, CountRequestStatus, Department } from '@prisma/client';

export function fiscalCountRequestDue(
  dueDateYmd: string,
  todayYmd: string,
  status: CountRequestStatus
): boolean {
  if (status !== 'OPEN' && status !== 'STARTED') return false;
  return todayYmd >= dueDateYmd;
}

export function formatFiscalCountDueLabel(scope: CountRequestScope, departments: Department[]): string {
  if (scope === 'STORE') return 'fiscal count — whole store';
  const list = [...departments].sort().join(', ');
  return `fiscal count — ${list}`;
}

export function mergeDueLabels(parts: string[]): string {
  return parts.filter(Boolean).join(' + ');
}