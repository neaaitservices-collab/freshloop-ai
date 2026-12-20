'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/Button';
import { useDepartmentOptions } from '@/hooks/use-department-options';

type BulkMode = 'import_all' | 'create_unmatched';

type DryRunResult = {
  created: number;
  departmentFromCategory: number;
  departmentFallback: number;
  skippedSuggested: number;
  barcodeConflicts: { externalItemId: string; name: string; barcode: string | null }[];
};

export type PosCatalogBulkImportActionsProps = {
  mode: BulkMode;
  squareConnected: boolean;
  activeProducts: number;
  totalPosItems?: number;
  onDone: () => Promise<void> | void;
};

export function PosCatalogBulkImportActions({
  mode,
  squareConnected,
  activeProducts,
  totalPosItems,
  onDone,
}: PosCatalogBulkImportActionsProps) {
  const [confirmOpen, setConfirmOpen] = useState(false);
  const departmentOptions = useDepartmentOptions();
  const [fallbackDepartment, setFallbackDepartment] = useState('UNCATEGORIZED');
  const [dryRun, setDryRun] = useState<DryRunResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resultLine, setResultLine] = useState<string | null>(null);

  if (!squareConnected) return null;
  if (mode === 'import_all' && activeProducts > 0) return null;
  if (mode === 'create_unmatched' && activeProducts === 0) return null;

  const importLabel =
    mode === 'import_all'
      ? totalPosItems != null && totalPosItems > 0
        ? `Import all ${totalPosItems} items from Square`
        : 'Import all from Square'
      : 'Create all unmatched';

  async function loadDryRun() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/admin/pos/catalog/bulk-create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode,
          dryRun: true,
          fallbackDepartment,
        }),
      });
      const json = (await res.json()) as DryRunResult & { error?: string };
      if (!res.ok) throw new Error(json.error ?? 'Could not preview bulk import.');
      setDryRun(json);
      setConfirmOpen(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not preview bulk import.');
    } finally {
      setLoading(false);
    }
  }

  async function runCommit() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/admin/pos/catalog/bulk-create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode,
          dryRun: false,
          fallbackDepartment,
        }),
      });
      const json = (await res.json()) as DryRunResult & {
        error?: string;
        created?: number;
        skippedSuggested?: number;
      };
      if (!res.ok) throw new Error(json.error ?? 'Bulk import failed.');
      const conflicts = json.barcodeConflicts?.length ?? 0;
      if (mode === 'import_all') {
        setResultLine(
          `Imported ${json.created ?? 0} · ${json.departmentFromCategory ?? 0} from Square categories · ${json.departmentFallback ?? 0} fallback · 0 skipped · ${conflicts} barcode conflicts`
        );
      } else {
        setResultLine(
          `Created ${json.created ?? 0} · ${json.departmentFromCategory ?? 0} from Square categories · ${json.departmentFallback ?? 0} fallback · ${json.skippedSuggested ?? 0} left for review · ${conflicts} barcode conflicts`
        );
      }
      setConfirmOpen(false);
      setDryRun(null);
      await onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Bulk import failed.');
    } finally {
      setLoading(false);
    }
  }

  function onPickerChange(value: string) {
    setFallbackDepartment(value);
    setDryRun(null);
  }

  const createLabel =
    dryRun != null ? `Create all unmatched (${dryRun.created})` : importLabel;

  return (
    <div className="mt-3 space-y-2">
      {error ? (
        <p className="rounded-lg border border-rose-500/40 bg-rose-950/40 px-3 py-2 text-sm text-rose-200">
          {error}
        </p>
      ) : null}
      {resultLine ? (
        <p className="rounded-lg border border-emerald-500/35 bg-emerald-950/35 px-3 py-2 text-sm text-emerald-100">
          {resultLine}
        </p>
      ) : null}
      {!confirmOpen ? (
        <Button
          type="button"
          variant={mode === 'import_all' ? 'primary' : 'secondary'}
          className="min-h-11 w-full"
          disabled={loading}
          onClick={() => void loadDryRun()}
        >
          {loading ? 'Loading preview…' : mode === 'create_unmatched' ? createLabel : importLabel}
        </Button>
      ) : null}
      {mode === 'import_all' && !confirmOpen ? (
        <p className="text-xs text-slate-500">
          Creates one FreshLoop product per Square item with its name, barcode/SKU, retail price and
          department from its Square category, linked to Square. Items without a recognized Square
          category use the fallback department. Pack size is 1, and par uses the store default.
          Receiving invoices or catalog edits can add supplier, cost and par later.
        </p>
      ) : null}
      {confirmOpen && dryRun ? (
        <div className="rounded-xl border border-slate-700 bg-slate-900/60 p-3 space-y-3">
          <p className="text-sm text-slate-200">
            {dryRun.created} item{dryRun.created === 1 ? '' : 's'} to create
          </p>
          <p className="text-sm text-slate-400">
            {dryRun.departmentFromCategory} items get their department from the Square category ·{' '}
            {dryRun.departmentFallback} items will use the fallback department (
            {departmentOptions.find((row) => row.code === fallbackDepartment)?.name ?? fallbackDepartment})
          </p>
          {mode === 'create_unmatched' ? (
            <p className="text-sm text-slate-400">
              {dryRun.skippedSuggested} items with suggested matches stay for review.
            </p>
          ) : null}
          <label className="block text-[11px] font-bold uppercase tracking-wide text-slate-500">
            Fallback department
          </label>
          <select
            className="min-h-11 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 text-sm text-white"
            value={fallbackDepartment}
            onChange={(e) => onPickerChange(e.target.value)}
          >
            {departmentOptions.map((row) => (
              <option key={row.code} value={row.code}>
                {row.name}
              </option>
            ))}
          </select>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="primary"
              className="min-h-11"
              disabled={loading}
              onClick={() => void runCommit()}
            >
              {loading ? 'Working…' : mode === 'import_all' ? 'Import' : 'Create'}
            </Button>
            <Button
              type="button"
              variant="ghost"
              className="min-h-11"
              disabled={loading}
              onClick={() => {
                setConfirmOpen(false);
                setDryRun(null);
              }}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="secondary"
              className="min-h-11"
              disabled={loading}
              onClick={() => void loadDryRun()}
            >
              Refresh preview
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}