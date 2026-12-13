'use client';

import { useState } from 'react';
import { Tag } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { LazyLabelSettingsModal } from '@/components/modals/lazyModals';
import { isLabelPrintingEnabled } from '@/lib/config/featureFlags';

export function LabelSettingsEntryCard() {
  const [open, setOpen] = useState(false);

  if (!isLabelPrintingEnabled()) {
    return null;
  }

  return (
    <>
      <section
        id="labels"
        className="mt-10 scroll-mt-24 rounded-2xl border border-slate-800 bg-slate-900/60 p-5"
      >
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 items-start gap-3">
            <span className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-slate-700 bg-slate-950 text-emerald-400">
              <Tag className="h-5 w-5" aria-hidden />
            </span>
            <div className="min-w-0">
              <h2 className="text-lg font-black text-white">Labels</h2>
              <p className="mt-1 text-sm text-slate-400">
                Tag size, fields, store logo — deli production printing (Toronto, CAD).
              </p>
            </div>
          </div>
          <Button
            type="button"
            variant="primary"
            className="w-full shrink-0 sm:w-auto"
            onClick={() => setOpen(true)}
          >
            Set up labels
          </Button>
        </div>
      </section>

      <LazyLabelSettingsModal isOpen={open} onClose={() => setOpen(false)} />
    </>
  );
}