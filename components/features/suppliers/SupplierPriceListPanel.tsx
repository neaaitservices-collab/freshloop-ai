'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { formatCad } from '@/lib/utils/money';
import { isManager, type RoleName } from '@/lib/utils/roles';
import { PRICE_LIST_NEEDS_REVIEW_UNIT } from '@/lib/domains/suppliers/priceListParse';

type PriceListSummary = {
  id: string;
  status: 'DRAFT' | 'ACTIVE' | 'SUPERSEDED';
  sourceFileName: string;
  effectiveFrom: string;
  createdAt: string;
  _count: { lines: number };
};

type PriceListLine = {
  id: string;
  supplierSku: string | null;
  rawName: string;
  packDescription: string | null;
  unitCost: number;
  unit: string;
  productId: string | null;
  product?: { id: string; name: string } | null;
};

type UploadPreview = {
  list: { id: string; lines: PriceListLine[] };
  errors: Array<{ line: number; error?: string; needsReview?: boolean }>;
  matches: Array<{ line: number; productName: string | null; matchSource: string | null }>;
  reviewBlocked?: boolean;
};

function canViewPriceList(role: RoleName): boolean {
  return role === 'ADMIN' || role === 'STORE_MANAGER';
}

function canUploadPriceList(role: RoleName): boolean {
  return isManager(role);
}

function lineNeedsReview(line: PriceListLine): boolean {
  return line.unit === PRICE_LIST_NEEDS_REVIEW_UNIT;
}

async function readFilePayload(file: File): Promise<{ fileName: string; csvText?: string; fileBase64?: string }> {
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.xlsx') || lower.endsWith('.xls') || lower.endsWith('.pdf')) {
    const buffer = await file.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    let binary = '';
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return { fileName: file.name, fileBase64: btoa(binary) };
  }
  const csvText = await file.text();
  return { fileName: file.name, csvText };
}

export function SupplierPriceListPanel({
  supplierId,
  role,
}: {
  supplierId: string;
  role: RoleName;
}) {
  const viewer = canViewPriceList(role);
  const uploader = canUploadPriceList(role);
  const [lists, setLists] = useState<PriceListSummary[]>([]);
  const [preview, setPreview] = useState<UploadPreview | null>(null);
  const [draftLines, setDraftLines] = useState<PriceListLine[]>([]);
  const [reviewLineIds, setReviewLineIds] = useState<Set<string>>(() => new Set());
  const [excludedLineIds, setExcludedLineIds] = useState<Set<string>>(() => new Set());
  const [isPdfPreview, setIsPdfPreview] = useState(false);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [activating, setActivating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refreshLists = useCallback(async () => {
    if (!viewer) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const response = await fetch(`/api/admin/suppliers/${supplierId}/price-lists`, { cache: 'no-store' });
      const json = (await response.json()) as { success?: boolean; lists?: PriceListSummary[]; error?: string };
      if (!response.ok || !json.success || !json.lists) {
        throw new Error(json.error || 'Price lists could not be loaded.');
      }
      setLists(json.lists);
    } catch (cause: unknown) {
      setError(cause instanceof Error ? cause.message : 'Price lists could not be loaded.');
    } finally {
      setLoading(false);
    }
  }, [viewer, supplierId]);

  useEffect(() => {
    void refreshLists();
  }, [refreshLists]);

  useEffect(() => {
    if (preview?.list.lines) {
      setDraftLines(preview.list.lines.map((line) => ({ ...line })));
      setReviewLineIds(
        new Set(preview.list.lines.filter((line) => lineNeedsReview(line)).map((line) => line.id))
      );
      setExcludedLineIds(new Set());
      setIsPdfPreview(Boolean(preview.reviewBlocked));
    } else {
      setDraftLines([]);
      setReviewLineIds(new Set());
      setExcludedLineIds(new Set());
      setIsPdfPreview(false);
    }
  }, [preview]);

  const onFile = async (file: File | null) => {
    if (!file || !uploader) return;
    const lower = file.name.toLowerCase();
    const maxBytes = lower.endsWith('.pdf') ? 10 * 1024 * 1024 : 5 * 1024 * 1024;
    if (file.size > maxBytes) {
      setError(lower.endsWith('.pdf') ? 'PDF must be 10 MB or smaller.' : 'CSV/XLSX must be 5 MB or smaller.');
      return;
    }
    setUploading(true);
    setError(null);
    try {
      const payload = await readFilePayload(file);
      const response = await fetch(`/api/admin/suppliers/${supplierId}/price-lists`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'upload', ...payload }),
      });
      const json = (await response.json()) as UploadPreview & { success?: boolean; error?: string };
      if (response.status === 504) {
        throw new Error(json.error || 'Price list OCR timed out. Try a smaller PDF or upload CSV.');
      }
      if (!response.ok || !json.success || !json.list) {
        throw new Error(json.error || 'Upload failed.');
      }
      setPreview(json);
      await refreshLists();
    } catch (cause: unknown) {
      setError(cause instanceof Error ? cause.message : 'Upload failed.');
    } finally {
      setUploading(false);
    }
  };

  const updateDraftLine = (lineId: string, patch: Partial<PriceListLine>) => {
    setDraftLines((current) =>
      current.map((line) => (line.id === lineId ? { ...line, ...patch } : line))
    );
  };

  const excludeLine = (lineId: string) => {
    setExcludedLineIds((current) => new Set(current).add(lineId));
  };

  const activate = async (listId: string) => {
    setActivating(true);
    setError(null);
    try {
      const visibleLines = draftLines.filter((line) => !excludedLineIds.has(line.id));
      const lineEdits = isPdfPreview
        ? visibleLines
            .filter((line) => reviewLineIds.has(line.id))
            .map((line) => ({
              lineId: line.id,
              rawName: line.rawName,
              supplierSku: line.supplierSku,
              packDescription: line.packDescription,
              unitCost: line.unitCost,
              unit: line.unit,
            }))
        : undefined;
      const response = await fetch(`/api/admin/suppliers/${supplierId}/price-lists`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'activate',
          listId,
          lineEdits,
          excludedLineIds: isPdfPreview ? [...excludedLineIds] : undefined,
        }),
      });
      const json = (await response.json()) as { success?: boolean; error?: string };
      if (!response.ok || !json.success) {
        throw new Error(json.error || 'Activate failed.');
      }
      setPreview(null);
      await refreshLists();
    } catch (cause: unknown) {
      setError(cause instanceof Error ? cause.message : 'Activate failed.');
    } finally {
      setActivating(false);
    }
  };

  if (!viewer) return null;

  const active = lists.find((row) => row.status === 'ACTIVE');
  const hasUnresolvedReview =
    isPdfPreview &&
    draftLines.some(
      (line) =>
        reviewLineIds.has(line.id) &&
        !excludedLineIds.has(line.id) &&
        (lineNeedsReview(line) || !line.rawName.trim() || !Number.isFinite(line.unitCost))
    );

  return (
    <section className="mt-6 border-t border-slate-800 pt-4" aria-labelledby="supplier-price-list-heading">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 id="supplier-price-list-heading" className="text-sm font-black uppercase tracking-wider text-slate-300">
            Price list
          </h3>
          <p className="mt-1 text-sm text-slate-400">
            {active
              ? `Active: ${active.sourceFileName} (${active._count.lines} lines)`
              : 'No active price list.'}
          </p>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row">
          <a
            href={`/api/admin/suppliers/${supplierId}/price-lists/template`}
            className="inline-flex min-h-11 items-center justify-center rounded-xl border border-slate-700 px-4 text-sm font-bold text-slate-200 hover:bg-slate-800"
            download
          >
            Template
          </a>
          {uploader ? (
            <label className="min-h-11 cursor-pointer rounded-xl bg-emerald-400 px-4 py-2.5 text-center text-sm font-bold text-slate-950 hover:bg-emerald-300">
              {uploading ? 'Uploading…' : 'Upload CSV/XLSX/PDF'}
              <input
                type="file"
                accept=".csv,.xlsx,.xls,.pdf,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/pdf"
                className="sr-only"
                disabled={uploading}
                onChange={(event) => void onFile(event.target.files?.[0] ?? null)}
              />
            </label>
          ) : null}
        </div>
      </div>

      {error ? (
        <p className="mt-3 text-sm text-amber-200" role="alert">
          {error}
        </p>
      ) : null}

      {loading ? (
        <p className="mt-3 text-sm text-slate-500">Loading price lists…</p>
      ) : null}

      {preview ? (
        <div className="mt-3 space-y-3 rounded-xl border border-slate-800 bg-slate-950/70 p-3">
          <p className="text-sm font-bold text-white">Preview — {preview.list.lines.length} lines</p>
          {preview.errors.length > 0 ? (
            <ul className="text-xs text-amber-200">
              {preview.errors.map((row) => (
                <li key={row.line}>
                  Line {row.line}: {row.error ?? 'Needs review'}
                </li>
              ))}
            </ul>
          ) : null}
          <ul className="max-h-64 space-y-2 overflow-y-auto text-sm">
            {draftLines
              .filter((line) => !excludedLineIds.has(line.id))
              .slice(0, 40)
              .map((line) => {
              const flagged = reviewLineIds.has(line.id);
              return (
                <li
                  key={line.id}
                  className={`rounded-lg border px-2 py-2 ${flagged ? 'border-amber-500/60 bg-amber-500/5' : 'border-slate-800'}`}
                >
                  {flagged ? (
                    <div className="grid gap-2 sm:grid-cols-2">
                      <label className="text-xs text-slate-400">
                        Product
                        <input
                          className="mt-1 w-full min-h-11 rounded-lg border border-slate-700 bg-slate-900 px-2 text-sm text-white"
                          value={line.rawName}
                          onChange={(event) => updateDraftLine(line.id, { rawName: event.target.value })}
                        />
                      </label>
                      <label className="text-xs text-slate-400">
                        Unit cost (CAD)
                        <input
                          type="number"
                          min={0}
                          step="0.01"
                          className="mt-1 w-full min-h-11 rounded-lg border border-slate-700 bg-slate-900 px-2 font-mono text-sm text-white tabular-nums"
                          value={line.unitCost}
                          onChange={(event) =>
                            updateDraftLine(line.id, { unitCost: Number(event.target.value) })
                          }
                        />
                      </label>
                      <label className="text-xs text-slate-400">
                        Unit
                        <input
                          className="mt-1 w-full min-h-11 rounded-lg border border-slate-700 bg-slate-900 px-2 text-sm text-white"
                          value={line.unit === PRICE_LIST_NEEDS_REVIEW_UNIT ? 'units' : line.unit}
                          onChange={(event) => updateDraftLine(line.id, { unit: event.target.value })}
                        />
                      </label>
                      <label className="text-xs text-slate-400">
                        Supplier SKU
                        <input
                          className="mt-1 w-full min-h-11 rounded-lg border border-slate-700 bg-slate-900 px-2 text-sm text-white"
                          value={line.supplierSku ?? ''}
                          onChange={(event) =>
                            updateDraftLine(line.id, { supplierSku: event.target.value || null })
                          }
                        />
                      </label>
                      <div className="sm:col-span-2">
                        <Button
                          type="button"
                          variant="ghost"
                          className="min-h-11 w-full text-amber-200"
                          onClick={() => excludeLine(line.id)}
                        >
                          Exclude line
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <span className="font-semibold text-white">{line.rawName}</span>
                      <span className="text-slate-400">
                        {' '}
                        · {formatCad(line.unitCost)}/{line.unit}
                      </span>
                    </>
                  )}
                  <span className="mt-1 block text-xs text-slate-500">
                    {line.product?.name ? `Matched: ${line.product.name}` : 'Unmatched'}
                  </span>
                </li>
              );
            })}
          </ul>
          {excludedLineIds.size > 0 ? (
            <p className="text-xs text-slate-500">{excludedLineIds.size} line(s) excluded from this list.</p>
          ) : null}
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button
              type="button"
              variant="success"
              className="min-h-11 flex-1"
              disabled={activating || (isPdfPreview && Boolean(hasUnresolvedReview))}
              onClick={() => void activate(preview.list.id)}
            >
              {activating ? 'Activating…' : 'Activate list'}
            </Button>
            <Button type="button" variant="ghost" className="min-h-11 flex-1" onClick={() => setPreview(null)}>
              Dismiss
            </Button>
          </div>
          {isPdfPreview && hasUnresolvedReview ? (
            <p className="text-xs text-amber-200">Fix or exclude every highlighted line before activating.</p>
          ) : null}
        </div>
      ) : null}

      {lists.length > 0 && !preview ? (
        <ul className="mt-3 space-y-2 text-sm text-slate-400">
          {lists.slice(0, 5).map((row) => (
            <li key={row.id}>
              {row.status} · {row.sourceFileName} · {row._count.lines} lines
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}