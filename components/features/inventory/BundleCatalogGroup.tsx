'use client';

import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { BundleCatalogCard } from '@/components/features/inventory/BundleCatalogCard';
import type { BundleCatalogCardView } from '@/lib/domains/bundles/bundleCatalogView';
import { cn } from '@/lib/utils/cn';

export function BundleCatalogGroup({
  bundles,
  onSelect,
}: {
  bundles: BundleCatalogCardView[];
  onSelect: (bundleId: string) => void;
}) {
  const [open, setOpen] = useState(true);
  if (bundles.length === 0) return null;

  const panelId = 'inventory-bundles';

  return (
    <section className="min-w-0 overflow-hidden rounded-2xl border border-slate-800/90 bg-slate-900/50 p-3 shadow-lg shadow-black/10">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((current) => !current)}
        className="mb-2 flex min-h-11 w-full items-center gap-2 rounded-lg px-1 text-left text-xs font-black uppercase tracking-wide text-slate-300"
      >
        <ChevronDown className={cn('h-4 w-4 shrink-0 transition', open && 'rotate-180')} />
        Bundles
        <span className="font-mono text-slate-500">({bundles.length})</span>
      </button>
      {open ? (
        <ul id={panelId} className="space-y-2">
          {bundles.map((bundle) => (
            <li key={bundle.id}>
              <BundleCatalogCard bundle={bundle} onSelect={() => onSelect(bundle.id)} />
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
