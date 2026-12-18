'use client';

import { usePathname } from 'next/navigation';
import { AdminDateFilter } from '@/components/features/admin/StatsDateFilter';
import { AdminViewTabs } from '@/components/features/admin/AdminViewTabs';
import { adminHeaderMode } from '@/lib/navigation/appChrome';
import { cn } from '@/lib/utils/cn';

/** Admin title and the inline section tabs (Settings lives on the tab row). */
export function AdminSectionHeader({
  titleTag,
  dateFilter,
}: {
  titleTag?: 'h1' | 'p';
  dateFilter?: boolean;
} = {}) {
  const pathname = usePathname();
  const derived = adminHeaderMode(pathname);
  if (!derived.show) return null;

  const resolvedTitleTag = titleTag ?? derived.titleTag;
  const resolvedDateFilter = dateFilter ?? derived.dateFilter;
  const Title = resolvedTitleTag;
  const topPad = resolvedDateFilter ? 'pt-4 sm:pt-6' : 'pt-6 sm:pt-8';

  return (
    <div
      className={cn(
        'mx-auto w-full min-w-0 max-w-7xl px-3 sm:px-6',
        topPad
      )}
    >
    <header className="mb-3">
      <div className="pb-1">
        <Title className="text-[22px] font-extrabold tracking-tight text-white">Admin</Title>
      </div>
      <AdminViewTabs />
      {resolvedDateFilter ? <AdminDateFilter /> : null}
    </header>
    </div>
  );
}
