'use client';

import React, { useEffect, useState } from 'react';
import { RecipeFusionResult } from '@/lib/types';
import { Printer, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { ModalBody, ModalFooter, ModalHeader, ModalShell } from '@/components/ui/layout';
import { DeliLabelSurface } from '@/components/features/labels/DeliLabelSurface';
import { isLegacyLabelPreset } from '@/lib/domains/labels/labelPresets';
import {
  DEFAULT_STORE_LABEL_SETTINGS,
  type StoreLabelSettingsResponse,
} from '@/lib/domains/labels/labelSettingsTypes';

export interface DeliLabelModalProps {
  isOpen: boolean;
  onClose: () => void;
  recipe: RecipeFusionResult | null;
}

const PRINT_STYLE_ID = 'deli-label-print-page';

/**
 * Thermal-style deli tag preview. Only `.deli-label-print-surface` is visible when printing.
 */
export function DeliLabelModal({ isOpen, onClose, recipe }: DeliLabelModalProps) {
  const [labelSettings, setLabelSettings] = useState<StoreLabelSettingsResponse>({
    ...DEFAULT_STORE_LABEL_SETTINGS,
    logoSignedUrl: null,
  });

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch('/api/admin/settings/labels', { cache: 'no-store' });
        const json = (await res.json()) as {
          success?: boolean;
          settings?: StoreLabelSettingsResponse;
        };
        if (!cancelled && res.ok && json.success && json.settings) {
          setLabelSettings(json.settings);
        }
      } catch {
        if (!cancelled) {
          setLabelSettings({ ...DEFAULT_STORE_LABEL_SETTINGS, logoSignedUrl: null });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isOpen]);

  if (!recipe) return null;

  const legacyLayout = isLegacyLabelPreset(labelSettings);

  const handlePrint = () => {
    window.print();
  };

  return (
    <ModalShell
      open={isOpen}
      onClose={onClose}
      width="sm"
      panelClassName="deli-label-modal-root max-w-md rounded-t-2xl border-slate-800 bg-slate-950 sm:rounded-2xl"
      overlayClassName="no-print bg-black/85 p-0 sm:p-4"
    >
      <ModalHeader className="no-print border-slate-800 px-4 py-3">
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-widest text-slate-500">
              Deli label
            </p>
            <h2 id="deli-label-title" className="text-sm font-extrabold text-slate-100">
              Thermal print preview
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

      <ModalBody className="p-4 sm:p-5">
        <DeliLabelSurface
          recipe={recipe}
          settings={labelSettings}
          printStyleId={legacyLayout ? undefined : PRINT_STYLE_ID}
          className={legacyLayout ? 'mx-auto w-full max-w-[320px]' : 'mx-auto'}
        />
      </ModalBody>

      <ModalFooter className="no-print flex gap-2 border-slate-800 p-4">
        <Button type="button" variant="secondary" className="flex-1" onClick={onClose}>
          Close
        </Button>
        <Button type="button" variant="primary" className="flex-1" onClick={handlePrint}>
          <Printer className="h-4 w-4" />
          Print tag
        </Button>
      </ModalFooter>
    </ModalShell>
  );
}