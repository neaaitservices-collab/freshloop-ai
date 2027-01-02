'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

const ADD_BUTTON =
  'inline-flex min-h-[44px] shrink-0 items-center justify-center gap-2 rounded-xl border border-slate-800 bg-slate-900/60 px-4 py-2.5 text-sm font-bold text-slate-300 transition hover:bg-slate-800/80 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-slate-600 sm:min-h-[48px]';

export function AddCatalogItemMenu({
  onAddBundle,
}: {
  onAddBundle: () => void;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);

  return (
    <div className="relative shrink-0">
      <button
        type="button"
        className={ADD_BUTTON}
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={() => setOpen((current) => !current)}
      >
        + Add
      </button>
      {open ? (
        <div
          role="menu"
          aria-label="Add catalog item"
          className="absolute right-0 z-20 mt-2 w-72 rounded-xl border border-slate-800 bg-slate-950 p-1 shadow-lg shadow-black/30"
        >
          <button
            type="button"
            role="menuitem"
            className="flex min-h-11 w-full flex-col items-start rounded-lg px-3 py-2 text-left hover:bg-slate-800"
            onClick={() => {
              setOpen(false);
              router.push('/receive');
            }}
          >
            <span className="text-sm font-bold text-white">Product</span>
            <span className="text-xs text-slate-400">Added when you receive it on Receive</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className="flex min-h-11 w-full flex-col items-start rounded-lg px-3 py-2 text-left hover:bg-slate-800"
            onClick={() => {
              setOpen(false);
              onAddBundle();
            }}
          >
            <span className="text-sm font-bold text-white">Bundle</span>
            <span className="text-xs text-slate-400">Sold as one item, built from catalog parts</span>
          </button>
        </div>
      ) : null}
    </div>
  );
}
