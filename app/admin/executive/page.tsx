import { permanentRedirect } from 'next/navigation';
import { guardFreshPage } from '@/lib/auth/pageGuard';
import { parseRoiPeriod } from '@/lib/domains/executive/roiPeriod';

const PERIOD_TO_PRESET = {
  '30d': 'last30',
  '90d': 'last90',
  mtd: 'mtd',
} as const;

export const dynamic = 'force-dynamic';

export default async function ExecutiveAnalyticsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await guardFreshPage('/admin/executive');
  const params = await searchParams;
  const preset = PERIOD_TO_PRESET[parseRoiPeriod(params.period)];
  permanentRedirect(`/admin?preset=${preset}`);
}