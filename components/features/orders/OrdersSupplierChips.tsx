'use client';

import { cn } from '@/lib/utils/cn';

export type OrdersChipOption = {
  id: string;
  label: string;
  count: number;
};

export function OrdersSupplierChips({
  chips,
  selectedId,
  onSelect,
}: {
  chips: readonly OrdersChipOption[];
  selectedId: string;
  onSelect: (id: string) => void;
}) {
  if (chips.length === 0) return null;
  return (
    <div
      className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      role="tablist"
      aria-label="Suppliers"
    >
      {chips.map((chip) => {
        const selected = chip.id === selectedId;
        return (
          <button
            key={chip.id}
            type="button"
            role="tab"
            aria-selected={selected}
            onClick={() => onSelect(chip.id)}
            className={cn(
              'inline-flex min-h-11 shrink-0 items-center rounded-full border px-3 text-sm font-semibold',
              selected
                ? 'border-emerald-700/80 bg-emerald-950/50 text-emerald-100'
                : 'border-slate-700 bg-slate-900 text-slate-300'
            )}
          >
            {chip.label} ({chip.count})
          </button>
        );
      })}
    </div>
  );
}
