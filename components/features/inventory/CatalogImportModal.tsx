'use client';

import { useMemo, useState } from 'react';
import { X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { ModalBody, ModalHeader, ModalShell } from '@/components/ui/layout';
const CATALOG_IMPORT_TEMPLATE_CSV =
  'Name,Barcode,Department,Retail Price,Unit Type\nExample Apples,4011,Produce,2.99,each\n';

type CatalogCsvImportResult = {
  created: number;
  updated: number;
  skipped: number;
  conflicts: { rowIndex: number; name: string; reason: string }[];
  sampleRows: {
    rowIndex: number;
    name: string;
    barcode: string | null;
    action: string;
    reason?: string;
  }[];
};

type Step = 'pick' | 'preview';

export function CatalogImportModal({
  open,
  onClose,
  onImported,
}: {
  open: boolean;
  onClose: () => void;
  onImported: () => void;
}) {
  const [step, setStep] = useState<Step>('pick');
  const [csv, setCsv] = useState('');
  const [fileLabel, setFileLabel] = useState<string | null>(null);
  const [preview, setPreview] = useState<CatalogCsvImportResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const importCount = preview ? preview.created + preview.updated : 0;

  const summary = useMemo(() => {
    if (!preview) return null;
    return `${preview.created} new at 0 stock · ${preview.updated} updated · ${preview.skipped} skipped · ${preview.conflicts.length} conflicts`;
  }, [preview]);

  function reset() {
    setStep('pick');
    setCsv('');
    setFileLabel(null);
    setPreview(null);
    setError(null);
    setBusy(false);
  }

  function handleClose() {
    reset();
    onClose();
  }

  async function readFile(file: File) {
    setError(null);
    const text = await file.text();
    setCsv(text);
    setFileLabel(file.name);
  }

  async function runPreview() {
    if (!csv.trim()) {
      setError('Choose a CSV file first.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/inventory/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ csv, dryRun: true }),
      });
      const json = (await res.json()) as CatalogCsvImportResult & { success?: boolean; error?: string };
      if (!res.ok || !json.success) throw new Error(json.error ?? 'Preview failed.');
      setPreview(json);
      setStep('preview');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Preview failed.');
    } finally {
      setBusy(false);
    }
  }

  async function runImport() {
    if (!csv.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/inventory/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ csv, dryRun: false }),
      });
      const json = (await res.json()) as CatalogCsvImportResult & { success?: boolean; error?: string };
      if (!res.ok || !json.success) throw new Error(json.error ?? 'Import failed.');
      onImported();
      handleClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Import failed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <ModalShell
      open={open}
      onClose={handleClose}
      width="lg"
      panelClassName="flex max-h-[92vh] flex-col border-slate-800 bg-slate-950"
      labelledBy="catalog-import-title"
    >
      <ModalHeader className="shrink-0 border-slate-800 px-4 py-3 sm:px-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-widest text-slate-500">Inventory</p>
            <h2 id="catalog-import-title" className="text-lg font-black text-white">
              Import catalog CSV
            </h2>
            <p className="mt-1 text-sm text-slate-400">Adds or updates items at zero stock. Stock and aliases are not overwritten.</p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            className="min-h-11 min-w-11 rounded-xl border border-slate-800 bg-slate-900 p-2 text-slate-400 hover:text-white"
            aria-label="Close"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      </ModalHeader>
      <ModalBody className="min-h-0 flex-1 overflow-y-auto px-4 pb-5 pt-2 sm:px-5">
        {error ? (
          <p className="mb-4 rounded-xl border border-rose-500/40 bg-rose-950/40 px-3 py-2 text-sm text-rose-200">
            {error}
          </p>
        ) : null}

        {step === 'pick' ? (
          <div className="space-y-4">
            <p className="text-sm text-slate-400">
              <a
                href={`data:text/csv;charset=utf-8,${encodeURIComponent(CATALOG_IMPORT_TEMPLATE_CSV)}`}
                download="freshloop-catalog-template.csv"
                className="font-bold text-emerald-300 underline-offset-2 hover:underline"
              >
                Download CSV template
              </a>
            </p>
            <label className="block">
              <span className="text-xs font-bold uppercase tracking-wide text-slate-500">Catalog file</span>
              <input
                type="file"
                accept=".csv,text/csv"
                className="mt-2 block w-full text-sm text-slate-300 file:mr-3 file:rounded-lg file:border-0 file:bg-slate-800 file:px-3 file:py-2 file:text-sm file:font-bold file:text-emerald-200"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void readFile(file);
                }}
              />
              {fileLabel ? <p className="mt-2 font-mono text-xs text-slate-500">{fileLabel}</p> : null}
            </label>
            <Button type="button" variant="primary" disabled={busy || !csv} onClick={() => void runPreview()}>
              {busy ? 'Previewing…' : 'Preview import'}
            </Button>
          </div>
        ) : (
          <div className="space-y-4">
            {summary ? (
              <p className="rounded-xl border border-emerald-500/30 bg-emerald-950/30 px-3 py-2 text-sm text-emerald-100">
                {summary}
              </p>
            ) : null}
            {preview?.conflicts.length ? (
              <section className="rounded-xl border border-amber-500/30 bg-amber-950/20 p-3">
                <h3 className="text-sm font-bold text-amber-100">Conflicts</h3>
                <ul className="mt-2 max-h-32 space-y-1 overflow-y-auto text-xs text-amber-100/90">
                  {preview.conflicts.slice(0, 20).map((row) => (
                    <li key={`${row.rowIndex}-${row.reason}`}>
                      Row {row.rowIndex}: {row.name} — {row.reason}
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
            <section className="rounded-xl border border-slate-800 bg-slate-950/50 p-3">
              <h3 className="text-sm font-bold text-slate-200">Sample rows</h3>
              <ul className="mt-2 max-h-48 space-y-2 overflow-y-auto text-xs text-slate-400">
                {(preview?.sampleRows ?? []).map((row) => (
                  <li key={row.rowIndex} className="rounded-lg border border-slate-800 px-2 py-1.5">
                    <span className="font-bold text-slate-200">{row.name}</span>{' '}
                    <span className="text-slate-500">({row.action})</span>
                    {row.barcode ? <span className="ml-2 font-mono text-slate-500">{row.barcode}</span> : null}
                    {row.reason ? <span className="mt-0.5 block text-amber-200/80">{row.reason}</span> : null}
                  </li>
                ))}
              </ul>
            </section>
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="ghost" disabled={busy} onClick={() => setStep('pick')}>
                Back
              </Button>
              <Button type="button" variant="primary" disabled={busy || importCount === 0} onClick={() => void runImport()}>
                {busy ? 'Importing…' : `Import ${importCount} item${importCount === 1 ? '' : 's'}`}
              </Button>
            </div>
          </div>
        )}
      </ModalBody>
    </ModalShell>
  );
}