'use client';

import Link from 'next/link';
import { CountDueBadge } from '@/components/features/inventory/CountDueBadge';

const countsLinkClass =
  'inline-flex min-h-[44px] shrink-0 items-center justify-center gap-2 rounded-xl border border-slate-800 bg-slate-900/60 px-4 py-2.5 text-sm font-bold text-slate-300 transition hover:bg-slate-800/80 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-slate-600 sm:min-h-[48px]';

export function CountsLinkButton({ visible }: { visible: boolean }) {
  if (!visible) return null;
  return (
    <div className="flex shrink-0 flex-col items-stretch gap-2">
      <CountDueBadge />
      <Link href="/inventory/counts" className={countsLinkClass}>
        Counts
      </Link>
    </div>
  );
}