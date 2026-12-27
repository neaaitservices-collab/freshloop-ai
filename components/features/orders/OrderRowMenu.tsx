'use client';

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { MoreHorizontal } from 'lucide-react';

export function OrderRowMenu({
  itemName,
  supplierControl,
  parControl,
}: {
  itemName: string;
  supplierControl: ReactNode;
  parControl?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [changingSupplier, setChangingSupplier] = useState(false);
  const [editingPar, setEditingPar] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Node) || !rootRef.current?.contains(target)) {
        setOpen(false);
        setChangingSupplier(false);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        setChangingSupplier(false);
      }
    };
    document.addEventListener('mousedown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative shrink-0">
      <button
        type="button"
        className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-xl text-slate-400 hover:bg-slate-800 hover:text-slate-100"
        aria-label={`Actions for ${itemName}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        onClick={() => {
          setOpen((current) => !current);
          setChangingSupplier(false);
          setEditingPar(false);
        }}
      >
        <MoreHorizontal className="h-4 w-4" aria-hidden />
      </button>
      {open ? (
        <div
          id={menuId}
          role="menu"
          className="absolute right-0 z-20 mt-1 w-56 rounded-xl border border-slate-700 bg-slate-950 p-2 shadow-lg"
        >
          {parControl ? (
            <button
              type="button"
              role="menuitem"
              className="flex min-h-11 w-full items-center rounded-lg px-2 text-left text-sm font-semibold text-slate-100 hover:bg-slate-800"
              onClick={() => {
                setEditingPar(true);
                setChangingSupplier(false);
              }}
            >
              Edit par
            </button>
          ) : null}
          <button
            type="button"
            role="menuitem"
            className="flex min-h-11 w-full items-center rounded-lg px-2 text-left text-sm font-semibold text-slate-100 hover:bg-slate-800"
            onClick={() => {
              setChangingSupplier(true);
              setEditingPar(false);
            }}
          >
            Change supplier
          </button>
          {editingPar && parControl ? <div className="mt-2">{parControl}</div> : null}
          {changingSupplier ? <div className="mt-2">{supplierControl}</div> : null}
        </div>
      ) : null}
    </div>
  );
}
