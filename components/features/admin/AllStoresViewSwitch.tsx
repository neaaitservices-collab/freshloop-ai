'use client';

import { useCallback, useMemo } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { cn } from '@/lib/utils/cn';
import { FOCUS_RING } from '@/lib/ui/focusRing';

export type AllStoresView = 'stores' | 'inventory' | 'invoices';

const VIEWS: { id: AllStoresView; label: string }[] = [
  { id: 'stores', label: 'Stores' },
  { id: 'inventory', label: 'Inventory' },
  { id: 'invoices', label: 'Invoices' },
];

export function AllStoresViewSwitch({ active }: { active: AllStoresView }) {
  const router = useRouter();
  const params = useSearchParams();

  const hrefFor = useCallback(
    (view: AllStoresView) => {
      const next = new URLSearchParams(params.toString());
      if (view === 'stores') {
        next.delete('allView');
      } else {
        next.set('allView', view);
      }
      const query = next.toString();
      return query ? `/admin?${query}` : '/admin';
    },
    [params]
  );

  const replace = useCallback(
    (view: AllStoresView) => {
      router.replace(hrefFor(view));
    },
    [hrefFor, router]
  );

  const labels = useMemo(() => VIEWS, []);

  return (
    <div
      className="flex w-full min-w-0 gap-1 rounded-xl border border-slate-800 bg-slate-950 p-0.5"
      role="tablist"
      aria-label="All stores views"
    >
      {labels.map((view) => {
        const pressed = active === view.id;
        return (
          <button
            key={view.id}
            type="button"
            role="tab"
            aria-selected={pressed}
            onClick={() => replace(view.id)}
            className={cn(
              'inline-flex min-h-11 min-w-0 flex-1 items-center justify-center rounded-lg px-2 text-xs font-black',
              FOCUS_RING,
              pressed ? 'bg-slate-800 text-slate-50' : 'text-slate-400 hover:bg-slate-900 hover:text-slate-200'
            )}
          >
            {view.label}
          </button>
        );
      })}
    </div>
  );
}