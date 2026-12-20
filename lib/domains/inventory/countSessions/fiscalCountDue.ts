import { formatDepartmentList } from '@/lib/domains/catalog/departmentLabels';
import type { CountRequestScope, CountRequestStatus } from '@prisma/client';

export function fiscalCountRequestDue(
  dueDateYmd: string,
  todayYmd: string,
  status: CountRequestStatus
): boolean {
  if (status !== 'OPEN' && status !== 'STARTED') return false;
  return todayYmd >= dueDateYmd;
}

export function formatFiscalCountDueLabel(
  scope: CountRequestScope,
  departments: readonly string[],
  names?: ReadonlyMap<string, string>
): string {
  if (scope === 'STORE') return 'fiscal count — whole store';
  const sorted = [...departments].sort();
  const list = names
    ? formatDepartmentList(sorted, names)
    : sorted.join(', ');
  return `fiscal count — ${list}`;
}

export function mergeDueLabels(parts: string[]): string {
  return parts.filter(Boolean).join(' + ');
}