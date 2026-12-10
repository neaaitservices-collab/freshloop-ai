'use client';

import { useCallback, useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { LabelSettingsPanel } from '@/components/features/admin/LabelSettingsPanel';
import { ModalBody, ModalHeader, ModalShell } from '@/components/ui/layout';

export const LABEL_SETTINGS_DISCARD_CONFIRM =
  'You have unsaved label changes. Close without saving?';

export interface LabelSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export function LabelSettingsModal({ isOpen, onClose }: LabelSettingsModalProps) {
  const [dirty, setDirty] = useState(false);
  const [panelKey, setPanelKey] = useState(0);

  useEffect(() => {
    if (!isOpen) {
      setDirty(false);
      return;
    }
    setPanelKey((value) => value + 1);
  }, [isOpen]);

  const requestClose = useCallback(() => {
    if (dirty && !window.confirm(LABEL_SETTINGS_DISCARD_CONFIRM)) return;
    setDirty(false);
    onClose();
  }, [dirty, onClose]);

  return (
    <ModalShell
      open={isOpen}
      onClose={requestClose}
      width="lg"
      panelClassName="flex max-h-[92vh] flex-col border-slate-800 bg-slate-950"
      overlayClassName="bg-black/85 p-0 sm:p-4"
      labelledBy="label-settings-modal-title"
    >
      <ModalHeader className="shrink-0 border-slate-800 px-4 py-3 sm:px-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-widest text-slate-500">Settings</p>
            <h2 id="label-settings-modal-title" className="text-lg font-black text-white">
              Labels
            </h2>
            <p className="mt-1 text-sm text-slate-400">
              Tag size, fields, and store logo for production printing.
            </p>
          </div>
          <button
            type="button"
            onClick={requestClose}
            className="min-h-11 min-w-11 rounded-xl border border-slate-800 bg-slate-900 p-2 text-slate-400 hover:text-white"
            aria-label="Close"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      </ModalHeader>

      <ModalBody className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-5">
        {isOpen ? (
          <LabelSettingsPanel
            key={panelKey}
            layout="modal"
            onDirtyChange={setDirty}
            onSaved={() => {
              setDirty(false);
              onClose();
            }}
          />
        ) : null}
      </ModalBody>
    </ModalShell>
  );
}