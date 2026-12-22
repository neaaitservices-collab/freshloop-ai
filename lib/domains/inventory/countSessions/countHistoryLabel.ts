import { resolveDepartmentName } from '@/lib/domains/catalog/departmentLabels';
import { locationLabel } from '@/lib/domains/inventory/locationLabel';
import { formatTorontoDateTime } from '@/lib/domains/stats/storeTime';

export function countHistoryScopeLabel(
  session: { scopeLocation: string | null; scopeDepartment: string | null },
  names?: ReadonlyMap<string, string>
): string {
  if (session.scopeLocation) return locationLabel(session.scopeLocation);
  if (session.scopeDepartment) {
    return resolveDepartmentName(session.scopeDepartment, names);
  }
  return 'Department';
}

export function countHistoryDateLabel(session: {
  status: string;
  startedAt: string;
  submittedAt: string | null;
  approvedAt: string | null;
}): string {
  let iso = session.startedAt;
  if (session.status === 'APPROVED' && session.approvedAt) {
    iso = session.approvedAt;
  } else if (session.submittedAt) {
    iso = session.submittedAt;
  }
  return formatTorontoDateTime(iso);
}