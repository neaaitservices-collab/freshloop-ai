'use client';

import React, { useEffect, useId, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { sectionForHash } from '@/lib/domains/ui/collapsibleGroups';

export function CollapsibleSection({
  title,
  description,
  defaultOpen = false,
  children,
  className,
  anchorId,
  sectionId,
  keepMounted = false,
  hideWhenEmpty = false,
  open: openProp,
  onOpenChange,
  count,
}: {
  title: string;
  description?: string;
  defaultOpen?: boolean;
  children: React.ReactNode;
  className?: string;
  /** Deep-link target (e.g. `/admin#inventory-catalog`). */
  anchorId?: string;
  /** Hash mapping key from `sectionForHash`. Defaults to `anchorId`. */
  sectionId?: string;
  keepMounted?: boolean;
  hideWhenEmpty?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  count?: number;
}) {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(defaultOpen);
  const isControlled = openProp !== undefined;
  const open = isControlled ? openProp : uncontrolledOpen;
  const panelId = useId();
  const hashKey = sectionId ?? anchorId;

  const setOpen = (next: boolean) => {
    if (!isControlled) setUncontrolledOpen(next);
    onOpenChange?.(next);
  };

  useEffect(() => {
    if (!hashKey) return;
    const applyHash = () => {
      const raw = window.location.hash;
      if (sectionForHash(raw) !== hashKey) return;
      setOpen(true);
      const id = raw.replace(/^#/, '');
      requestAnimationFrame(() => {
        const el =
          (id ? document.getElementById(id) : null) ??
          (anchorId ? document.getElementById(anchorId) : null);
        el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    };
    applyHash();
    window.addEventListener('hashchange', applyHash);
    return () => window.removeEventListener('hashchange', applyHash);
    // Hash target is stable for a given section.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- open/onOpenChange would retrigger scroll
  }, [hashKey, anchorId]);

  const panel = (
    <div
      id={panelId}
      data-collapsible-panel=""
      hidden={keepMounted ? !open : undefined}
      className="border-t border-slate-800/80 px-4 pb-4 pt-3 sm:px-5 sm:pb-5"
    >{children}</div>
  );

  return (
    <section
      id={anchorId}
      className={cn(
        'rounded-2xl border border-slate-800/80 bg-slate-900/40',
        anchorId && 'scroll-mt-24',
        hideWhenEmpty && 'has-[[data-collapsible-panel]:not(:has(*))]:hidden',
        className
      )}
      onInvalidCapture={(event) => {
        if (open) return;
        setOpen(true);
        const target = event.target;
        if (target instanceof HTMLElement) {
          requestAnimationFrame(() => target.focus());
        }
      }}
    >
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen(!open)}
        className="flex w-full items-start justify-between gap-3 px-4 py-3 text-left sm:px-5"
      >
        <span className="min-w-0">
          <span className="text-sm font-black text-slate-100">
            {title}
            {count != null ? <span className="font-mono font-bold text-slate-500"> ({count})</span> : null}
          </span>
          {description ? (
            <span className="mt-0.5 block text-xs leading-snug text-slate-500">{description}</span>
          ) : null}
        </span>
        <ChevronDown
          className={cn('mt-0.5 h-4 w-4 shrink-0 text-slate-500 transition', open && 'rotate-180')}
          aria-hidden
        />
      </button>
      {keepMounted ? panel : open ? panel : null}
    </section>
  );
}
