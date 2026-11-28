import { Suspense } from 'react';
import { ExecutiveDashboard, ExecutiveDashboardSkeleton } from '@/components/features/executive/ExecutiveDashboard';
import { ExecutiveDashboardShell } from '@/components/features/executive/ExecutiveDashboardShell';
import { guardFreshPage } from '@/lib/auth/pageGuard';
import { loadRoiReport } from '@/lib/domains/executive/loadRoiReport';
import { parseRoiPeriod } from '@/lib/domains/executive/roiPeriod';

export const dynamic = 'force-dynamic';

async function LiveExecutiveDashboard({
  searchParams,
  canEditMonthlyCost,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
  canEditMonthlyCost: boolean;
}) {
  await guardFreshPage('/admin/executive');
  const params = await searchParams;
  const report = await loadRoiReport(parseRoiPeriod(params.period));
  return <ExecutiveDashboard report={report} canEditMonthlyCost={canEditMonthlyCost} />;
}

export default async function ExecutiveAnalyticsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await guardFreshPage('/admin/executive');
  return (
    <ExecutiveDashboardShell>
      <Suspense fallback={<ExecutiveDashboardSkeleton />}>
        <LiveExecutiveDashboard searchParams={searchParams} canEditMonthlyCost={user.role === 'ADMIN'} />
      </Suspense>
    </ExecutiveDashboardShell>
  );
}
