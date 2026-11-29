import { Suspense } from 'react';
import { redirect } from 'next/navigation';
import { ExecutiveDashboard, ExecutiveDashboardSkeleton } from '@/components/features/executive/ExecutiveDashboard';
import { ExecutiveDashboardShell } from '@/components/features/executive/ExecutiveDashboardShell';
import { AuthError } from '@/lib/auth/session';
import { guardFreshPage } from '@/lib/auth/pageGuard';
import { loadRoiReport } from '@/lib/domains/executive/loadRoiReport';
import { parseRoiPeriod } from '@/lib/domains/executive/roiPeriod';

export const dynamic = 'force-dynamic';

async function LiveExecutiveDashboard({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await guardFreshPage('/admin/executive');
  const params = await searchParams;
  const report = await loadRoiReport(parseRoiPeriod(params.period)).catch((error: unknown) => {
    if (error instanceof AuthError && error.status === 403) redirect('/admin');
    throw error;
  });
  return <ExecutiveDashboard report={report} />;
}

export default async function ExecutiveAnalyticsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await guardFreshPage('/admin/executive');
  return (
    <ExecutiveDashboardShell>
      <Suspense fallback={<ExecutiveDashboardSkeleton />}>
        <LiveExecutiveDashboard searchParams={searchParams} />
      </Suspense>
    </ExecutiveDashboardShell>
  );
}
