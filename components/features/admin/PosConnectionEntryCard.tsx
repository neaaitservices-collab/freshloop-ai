'use client';

import { useState } from 'react';
import { Plug } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { LazyPosConnectionModal } from '@/components/modals/lazyModals';

export function PosConnectionEntryCard({ squareConnected = false }: { squareConnected?: boolean }) {
  const [open, setOpen] = useState(false);
  const heading = squareConnected ? 'Square POS connected' : 'Connect your POS';
  const buttonLabel = squareConnected ? 'Manage POS' : 'Connect your POS';

  return (
    <>
      <section
        id="pos"
        className="mt-10 scroll-mt-24 rounded-2xl border border-slate-800 bg-slate-900/60 p-5"
      >
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 items-start gap-3">
            <span className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-slate-700 bg-slate-950 text-emerald-400">
              <Plug className="h-5 w-5" aria-hidden />
            </span>
            <div className="min-w-0">
              <h2 className="text-lg font-black text-white">{heading}</h2>
              <p className="mt-1 text-sm text-slate-400">
                Square sync for daily sales (Toronto, CAD) and bundles.
              </p>
            </div>
          </div>
          <Button
            type="button"
            variant="primary"
            className="w-full shrink-0 sm:w-auto"
            onClick={() => setOpen(true)}
          >
            {buttonLabel}
          </Button>
        </div>
      </section>

      <LazyPosConnectionModal isOpen={open} onClose={() => setOpen(false)} />
    </>
  );
}