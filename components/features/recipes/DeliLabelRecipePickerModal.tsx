'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { Printer, X } from 'lucide-react';
import type { RecipeFusionResult } from '@/lib/types';
import { Button } from '@/components/ui/Button';
import { ModalBody, ModalFooter, ModalHeader, ModalShell } from '@/components/ui/layout';

export interface DeliLabelRecipePickerModalProps {
  isOpen: boolean;
  recipes: RecipeFusionResult[];
  onClose: () => void;
  onConfirm: (recipes: RecipeFusionResult[]) => void;
}

export function DeliLabelRecipePickerModal({
  isOpen,
  recipes,
  onClose,
  onConfirm,
}: DeliLabelRecipePickerModalProps) {
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (!isOpen) return;
    setSelectedIds(new Set());
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  const sorted = useMemo(
    () =>
      [...recipes].sort((a, b) =>
        a.recipeName.localeCompare(b.recipeName, undefined, { sensitivity: 'base' })
      ),
    [recipes]
  );

  const toggle = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selected = sorted.filter((r) => selectedIds.has(r.id));

  if (!isOpen) return null;

  return (
    <ModalShell open={isOpen} onClose={onClose} width="md" overlayClassName="bg-black/85 p-4">
      <ModalHeader className="border-slate-800 px-4 py-3">
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="text-xs font-bold uppercase tracking-widest text-slate-500">Print labels</p>
            <h2 id="deli-picker-title" className="text-sm font-extrabold text-slate-100">
              Choose recipes
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-11 min-w-11 rounded-xl border border-slate-800 bg-slate-900 p-2 text-slate-400 hover:text-white"
            aria-label="Close"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      </ModalHeader>
      <ModalBody className="max-h-[50vh] overflow-y-auto px-4 py-3">
        {sorted.length === 0 ? (
          <p className="text-sm text-slate-400">No recipes available to print.</p>
        ) : (
          <ul className="space-y-2">
            {sorted.map((recipe) => (
              <li key={recipe.id}>
                <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border border-slate-800 bg-slate-950/80 px-3 py-2">
                  <input
                    type="checkbox"
                    checked={selectedIds.has(recipe.id)}
                    onChange={() => toggle(recipe.id)}
                    className="h-5 w-5 rounded border-slate-600 bg-slate-900 text-emerald-500"
                  />
                  <span className="min-w-0 flex-1 text-sm font-bold text-slate-100">{recipe.recipeName}</span>
                  <span className="text-xs font-semibold text-slate-500">{recipe.category}</span>
                </label>
              </li>
            ))}
          </ul>
        )}
      </ModalBody>
      <ModalFooter className="border-slate-800 px-4 py-3">
        <Button type="button" variant="secondary" className="min-h-11" onClick={onClose}>
          Cancel
        </Button>
        <Button
          type="button"
          variant="primary"
          className="min-h-11 gap-1.5 font-bold"
          disabled={selected.length === 0}
          onClick={() => {
            onConfirm(selected);
            onClose();
          }}
        >
          <Printer className="h-4 w-4" aria-hidden />
          Print {selected.length > 0 ? `(${selected.length})` : ''}
        </Button>
      </ModalFooter>
    </ModalShell>
  );
}