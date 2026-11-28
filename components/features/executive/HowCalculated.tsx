'use client';

import { useId, useState } from 'react';
import { Info } from 'lucide-react';

export function HowCalculated({ label, text }: { label: string; text: string }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <span className="mt-1 block">
      <button
        type="button"
        className="inline-flex min-h-11 items-center gap-1 rounded-lg px-1 text-left text-[11px] font-bold text-slate-400"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((current) => !current)}
      >
        <Info className="h-3.5 w-3.5 shrink-0" aria-hidden />
        How {label} is calculated
      </button>
      {open ? (
        <span id={id} role="tooltip" className="mt-1 block text-[11px] leading-snug text-slate-300">
          {text}
        </span>
      ) : null}
    </span>
  );
}
