import { prisma } from '@/lib/db/prisma';
import { InventoryLedgerError } from '@/lib/domains/inventory/ledger';
import { getCountSessionReview } from '@/lib/domains/inventory/countSessions/countSessions';
import { loadCountDepartmentRefs } from '@/lib/domains/inventory/countSessions/countDepartmentScopeDb';
import {
  groupCountReviewByDepartment,
  type CountDepartmentReport,
} from '@/lib/domains/inventory/countSessions/countReportByDepartment';
import {
  summarizeCountReview,
  type CountReportSummary,
} from '@/lib/domains/inventory/countSessions/countReportSummary';
import {
  countReportDateLabel,
  formatCountDepartmentLabel,
} from '@/lib/domains/inventory/countSessions/countReportText';
import type { CountSessionSummary } from '@/lib/domains/inventory/countSessions/countSessionTypes';
import type { CountReviewLine } from '@/lib/domains/inventory/countSessions/countVariance';
import { getCountReportEmail } from '@/lib/domains/stats/countReportEmail';
import {
  findDefaultPinnedStoreSetting,
  getOperationalStoreSettings,
} from '@/lib/domains/stores/storeSettingsForStore';

export type CountReportData = {
  session: CountSessionSummary;
  lines: CountReviewLine[];
  summary: CountReportSummary;
  departmentReport: CountDepartmentReport;
  storeName: string | null;
  countReportEmail: string | null;
  departmentLabel: string;
  submittedByName: string | null;
  approvedByName: string | null;
  countDate: string;
};

function displayName(
  user: { id: string; name: string | null; email: string | null } | undefined,
  fallbackId: string | null
): string | null {
  if (!fallbackId) return null;
  const name = user?.name?.trim();
  if (name) return name;
  const email = user?.email?.trim();
  if (email) return email;
  return fallbackId;
}

export async function loadCountReportData(sessionId: string): Promise<CountReportData> {
  const review = await getCountSessionReview(sessionId);
  if (review.session.status !== 'SUBMITTED' && review.session.status !== 'APPROVED') {
    throw new InventoryLedgerError(
      'Count report can only be exported or emailed after the count is submitted.',
      'COUNT_STATUS',
      409
    );
  }

  const [operationalSettings, pinnedSettings, countReportEmail] = await Promise.all([
    getOperationalStoreSettings(),
    findDefaultPinnedStoreSetting(),
    getCountReportEmail(),
  ]);
  const storeName =
    operationalSettings?.storeName?.trim() || pinnedSettings?.storeName?.trim() || null;

  const actorIds = [review.session.submittedBy, review.session.approvedBy].filter(
    (id): id is string => Boolean(id)
  );
  const users =
    actorIds.length === 0
      ? []
      : await prisma.user.findMany({
          where: { id: { in: actorIds } },
          select: { id: true, name: true, email: true },
        });
  const usersById = new Map(users.map((user) => [user.id, user]));

  let departmentLabel = 'Full store';
  if (review.session.scopeDepartment) {
    const refs = await loadCountDepartmentRefs(prisma);
    departmentLabel =
      refs.get(review.session.scopeDepartment)?.name ??
      formatCountDepartmentLabel(review.session.scopeDepartment) ??
      review.session.scopeDepartment;
  }

  const countDate = countReportDateLabel(
    review.session.submittedAt ?? review.session.approvedAt ?? review.session.startedAt
  );

  return {
    session: review.session,
    lines: review.lines,
    summary: summarizeCountReview(review.lines),
    departmentReport: groupCountReviewByDepartment(review.lines),
    storeName,
    countReportEmail,
    departmentLabel,
    submittedByName: displayName(
      review.session.submittedBy ? usersById.get(review.session.submittedBy) : undefined,
      review.session.submittedBy
    ),
    approvedByName: displayName(
      review.session.approvedBy ? usersById.get(review.session.approvedBy) : undefined,
      review.session.approvedBy
    ),
    countDate,
  };
}
