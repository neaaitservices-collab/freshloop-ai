'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { formatCad } from '@/lib/utils/money';
import {
  canEditSharedCatalog,
  canEditSharedCatalogSubject,
} from '@/lib/auth/sharedCatalogAccess';
import { useRole } from '@/components/auth/RoleProvider';
import { type RoleName } from '@/lib/utils/roles';
import { PRICE_LIST_NEEDS_REVIEW_UNIT } from '@/lib/domains/suppliers/priceListParse';

type PriceListSummary = {
  id: string;
  status: 'DRAFT' | 'ACTIVE' | 'SUPERSEDED';
  sourceFileName: string;
  effectiveFrom: string;
  createdAt: string;
  _count: { lines: number };
};

export type PriceListLine = {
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
  return (
    role === 'ADMIN' ||
    role === 'STORE_MANAGER' ||
    role === 'INVENTORY_MANAGER'
  );
}

function canUploadPriceList(role: RoleName): boolean {
  return canEditSharedCatalog(role);
}

export function lineNeedsReview(line: PriceListLine): boolean {
  return line.unit === PRICE_LIST_NEEDS_REVIEW_UNIT;
}

export function priceListUploadUsesReviewFlow(reviewBlocked: boolean | undefined, sourceFileName: string): boolean {
  if (reviewBlocked) return true;
  const lower = sourceFileName.toLowerCase();
  return lower.includes('.pdf') || /\.(jpe?g|png|webp)/.test(lower);
}

const PREVIEW_MAX_OTHER_LINES = 40;
const MAX_MULTI_UPLOAD_BYTES = 20 * 1024 * 1024;

/** Flagged rows are always listed first; non-flagged rows are capped separately. */
export function buildPriceListPreviewDisplayLines(
  lines: PriceListLine[],
  reviewLineIds: ReadonlySet<string>,
  excludedLineIds: ReadonlySet<string>,
  options?: { maxOtherLines?: number }
): PriceListLine[] {
  const maxOtherLines = options?.maxOtherLines ?? PREVIEW_MAX_OTHER_LINES;
  const visible = lines.filter((line) => !excludedLineIds.has(line.id));
  const flagged = visible.filter((line) => reviewLineIds.has(line.id));
  const others = visible.filter((line) => !reviewLineIds.has(line.id)).slice(0, maxOtherLines);
  const seen = new Set<string>();
  const ordered: PriceListLine[] = [];
  for (const line of [...flagged, ...others]) {
    if (seen.has(line.id)) continue;
    seen.add(line.id);
    ordered.push(line);
  }
  return ordered;
}

export function priceListPreviewHasUnresolvedReview(
  isPdfPreview: boolean,
  draftLines: PriceListLine[],
  reviewLineIds: ReadonlySet<string>,
  excludedLineIds: ReadonlySet<string>
): boolean {
  if (!isPdfPreview) return false;
  return draftLines.some(
    (line) =>
      reviewLineIds.has(line.id) &&
      !excludedLineIds.has(line.id) &&
      (lineNeedsReview(line) ||
        !line.rawName.trim() ||
        !Number.isFinite(line.unitCost) ||
        priceListUnitFieldDisplay(line, true).unitInvalid)
  );
}

export function priceListUnitFieldDisplay(
  line: PriceListLine,
  flagged: boolean
): { value: string; placeholder: string; unitInvalid: boolean } {
  if (!flagged) {
    return { value: line.unit, placeholder: '', unitInvalid: false };
  }
  if (line.unit === PRICE_LIST_NEEDS_REVIEW_UNIT) {
    return { value: '', placeholder: 'Unit required', unitInvalid: true };
  }
  if (!line.unit.trim()) {
    return { value: '', placeholder: 'Unit required', unitInvalid: true };
  }
  return { value: line.unit, placeholder: '', unitInvalid: false };
}

type FilePayload = { fileName: string; csvText?: string; fileBase64?: string };

async function readFilePayload(file: File): Promise<FilePayload> {
  const lower = file.name.toLowerCase();
  if (
    lower.endsWith('.xlsx') ||
    lower.endsWith('.xls') ||
    lower.endsWith('.pdf') ||
    lower.endsWith('.jpg') ||
    lower.endsWith('.jpeg') ||
    lower.endsWith('.png') ||
    lower.endsWith('.webp')
  ) {
    const buffer = await file.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    let binary = '';
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return { fileName: file.name, fileBase64: btoa(binary) };
  }
  const csvText = await file.text();
  return { fileName: file.name, csvText };
}

function perFileMaxBytes(fileName: string): number {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.pdf') || /\.(jpe?g|png|webp)$/.test(lower)) return 10 * 1024 * 1024;
  return 5 * 1024 * 1024;
}

function validateSelectedFiles(files: File[]): string | null {
  if (files.length > 10) return 'Select at most 10 files.';
  let total = 0;
  for (const file of files) {
    const maxBytes = perFileMaxBytes(file.name);
    if (file.size > maxBytes) {
      const label = maxBytes === 10 * 1024 * 1024 ? 'PDF/photo must be 10 MB or smaller.' : 'CSV/XLSX must be 5 MB or smaller.';
      return label;
    }
    total += file.size;
  }
  if (total > MAX_MULTI_UPLOAD_BYTES) return 'Combined upload must be 20 MB or smaller.';
  return null;
}

export function SupplierPriceListPanel({
  supplierId,
  role,
}: {
  supplierId: string;
  role: RoleName;
}) {
  const { activeUser } = useRole();
  const extraRoles = activeUser?.extraRoles ?? [];
  const viewer = canViewPriceList(role) || extraRoles.includes('INVENTORY_MANAGER');
  const uploader = activeUser
    ? canEditSharedCatalogSubject({
        role: activeUser.role,
        extraRoles,
      })
    : canUploadPriceList(role);
  const [lists, setLists] = useState<PriceListSummary[]>([]);
  const [preview, setPreview] = useState<UploadPreview | null>(null);
  const [draftLines, setDraftLines] = useState<PriceListLine[]>([]);
  const [reviewLineIds, setReviewLineIds] = useState<Set<string>>(() => new Set());
  const [excludedLineIds, setExcludedLineIds] = useState<Set<string>>(() => new Set());
  const [isPdfPreview, setIsPdfPreview] = useState(false);
  const [activeListOpen, setActiveListOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [appending, setAppending] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [reviewingId, setReviewingId] = useState<string | null>(null);
  const [activating, setActivating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const appendInputRef = useRef<HTMLInputElement>(null);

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
      const summary = lists.find((row) => row.id === preview.list.id);
      setIsPdfPreview(
        priceListUploadUsesReviewFlow(
          preview.reviewBlocked,
          summary?.sourceFileName ?? 'price-list'
        )
      );
    } else {
      setDraftLines([]);
      setReviewLineIds(new Set());
      setExcludedLineIds(new Set());
      setIsPdfPreview(false);
    }
  }, [preview, lists]);

  const uploadFiles = async (files: File[], appendToListId?: string) => {
    if (!uploader || files.length === 0) return;
    const validationError = validateSelectedFiles(files);
    if (validationError) {
      setError(validationError);
      return;
    }
    if (appendToListId) setAppending(true);
    else setUploading(true);
    setError(null);
    try {
      const payloads = await Promise.all(files.map((file) => readFilePayload(file)));
      const body =
        payloads.length === 1 && !appendToListId
          ? { action: 'upload' as const, ...payloads[0] }
          : {
              action: 'upload' as const,
              files: payloads,
              ...(appendToListId ? { appendToListId } : {}),
            };
      const response = await fetch(`/api/admin/suppliers/${supplierId}/price-lists`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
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
      setAppending(false);
    }
  };

  const onFiles = async (fileList: FileList | null) => {
    if (!fileList?.length) return;
    await uploadFiles([...fileList]);
  };

  const openDraftReview = async (listId: string) => {
    setReviewingId(listId);
    setError(null);
    try {
      const response = await fetch(
        `/api/admin/suppliers/${supplierId}/price-lists?listId=${encodeURIComponent(listId)}`,
        { cache: 'no-store' }
      );
      const json = (await response.json()) as UploadPreview & { success?: boolean; error?: string };
      if (!response.ok || !json.success || !json.list) {
        throw new Error(json.error || 'Draft could not be opened.');
      }
      setPreview({
        list: json.list,
        errors: json.errors ?? [],
        matches: [],
        reviewBlocked: json.reviewBlocked,
      });
    } catch (cause: unknown) {
      setError(cause instanceof Error ? cause.message : 'Draft could not be opened.');
    } finally {
      setReviewingId(null);
    }
  };

  const deleteDraft = async (listId: string) => {
    if (!window.confirm('Delete this draft price list? This cannot be undone.')) return;
    setDeletingId(listId);
    setError(null);
    try {
      const response = await fetch(`/api/admin/suppliers/${supplierId}/price-lists`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'delete', listId }),
      });
      const json = (await response.json()) as { success?: boolean; error?: string };
      if (!response.ok || !json.success) {
        throw new Error(json.error || 'Delete failed.');
      }
      if (preview?.list.id === listId) setPreview(null);
      await refreshLists();
    } catch (cause: unknown) {
      setError(cause instanceof Error ? cause.message : 'Delete failed.');
    } finally {
      setDeletingId(null);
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
  const hasUnresolvedReview = priceListPreviewHasUnresolvedReview(
    isPdfPreview,
    draftLines,
    reviewLineIds,
    excludedLineIds
  );

  const previewLines = buildPriceListPreviewDisplayLines(draftLines, reviewLineIds, excludedLineIds);
  const hiddenOtherCount = Math.max(
    0,
    draftLines.filter((line) => !excludedLineIds.has(line.id) && !reviewLineIds.has(line.id)).length -
      PREVIEW_MAX_OTHER_LINES
  );

  const fileAccept =
    '.csv,.xlsx,.xls,.pdf,.jpg,.jpeg,.png,.webp,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/pdf,image/jpeg,image/png,image/webp';

  return (
    <section className="mt-6 border-t border-slate-800 pt-4" aria-labelledby="supplier-price-list-heading">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h3 id="supplier-price-list-heading" className="text-sm font-black uppercase tracking-wider text-slate-300">
            Price list
          </h3>
          <p className="mt-1 text-sm text-slate-400">
            {active
              ? `Active: ${active.sourceFileName} (${active._count.lines} lines)`
              : 'No active price list.'}
          </p>
          {active ? (
            <button
              type="button"
              className="mt-1 min-h-11 text-xs font-semibold text-emerald-300 hover:text-emerald-200"
              onClick={() => setActiveListOpen((open) => !open)}
            >
              {activeListOpen ? 'Hide active list details' : `View active list (${active._count.lines} lines)`}
            </button>
          ) : null}
        </div>
        <div className="flex w-full min-w-0 flex-col gap-2 sm:w-auto sm:flex-row">
          <a
            href={`/api/admin/suppliers/${supplierId}/price-lists/template`}
            className="inline-flex min-h-11 items-center justify-center rounded-xl border border-slate-700 px-4 text-sm font-bold text-slate-200 hover:bg-slate-800"
            download
          >
            Template
          </a>
          {uploader ? (
            <label className="min-h-11 cursor-pointer rounded-xl bg-emerald-400 px-4 py-2.5 text-center text-sm font-bold text-slate-950 hover:bg-emerald-300">
              {uploading ? 'Uploading…' : 'Upload files'}
              <input
                type="file"
                multiple
                accept={fileAccept}
                className="sr-only"
                disabled={uploading}
                onChange={(event) => {
                  void onFiles(event.target.files);
                  event.target.value = '';
                }}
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

      {active && activeListOpen ? (
        <p className="mt-2 break-words text-sm text-slate-400">
          {active.sourceFileName} · {active._count.lines} lines · effective{' '}
          {new Date(active.effectiveFrom).toLocaleDateString()}
        </p>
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
          {isPdfPreview && reviewLineIds.size > 0 ? (
            <p className="text-xs font-semibold text-amber-200">
              All flagged lines are shown at the top — fix or exclude each before activating.
            </p>
          ) : null}
          {uploader && preview.list.id ? (
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="ghost"
                className="min-h-11"
                disabled={appending}
                onClick={() => appendInputRef.current?.click()}
              >
                {appending ? 'Adding page…' : 'Add page'}
              </Button>
              <input
                ref={appendInputRef}
                type="file"
                multiple
                accept={fileAccept}
                className="sr-only"
                disabled={appending}
                onChange={(event) => {
                  const files = event.target.files ? [...event.target.files] : [];
                  event.target.value = '';
                  if (files.length > 0) void uploadFiles(files, preview.list.id);
                }}
              />
            </div>
          ) : null}
          <ul className="max-h-96 space-y-2 overflow-y-auto overflow-x-hidden text-sm">
            {previewLines.map((line) => {
              const flagged = reviewLineIds.has(line.id);
              const unitField = priceListUnitFieldDisplay(line, flagged);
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
                          className={`mt-1 w-full min-h-11 rounded-lg border bg-slate-900 px-2 text-sm text-white ${
                            unitField.unitInvalid ? 'border-amber-500' : 'border-slate-700'
                          }`}
                          value={unitField.value}
                          placeholder={unitField.placeholder}
                          aria-invalid={unitField.unitInvalid}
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
                      {line.packDescription ? (
                        <span className="text-slate-400"> · {line.packDescription}</span>
                      ) : null}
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
          {hiddenOtherCount > 0 ? (
            <p className="text-xs text-slate-500">
              Showing all flagged lines plus {PREVIEW_MAX_OTHER_LINES} other lines ({hiddenOtherCount} more not
              shown).
            </p>
          ) : null}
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
          {lists.slice(0, 8).map((row) => (
            <li
              key={row.id}
              className="flex flex-col gap-2 rounded-lg border border-slate-800/80 px-2 py-2 sm:flex-row sm:items-center sm:justify-between"
            >
              <span className="min-w-0 break-words">
                {row.status} · {row.sourceFileName} · {row._count.lines} lines
              </span>
              {row.status === 'DRAFT' && uploader ? (
                <div className="flex shrink-0 flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="ghost"
                    className="min-h-11 px-3"
                    disabled={reviewingId === row.id}
                    onClick={() => void openDraftReview(row.id)}
                  >
                    {reviewingId === row.id ? 'Opening…' : 'Review'}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    className="min-h-11 px-3 text-rose-200"
                    disabled={deletingId === row.id}
                    onClick={() => void deleteDraft(row.id)}
                  >
                    {deletingId === row.id ? 'Deleting…' : 'Delete'}
                  </Button>
                </div>
              ) : row.status === 'ACTIVE' ? (
                <span className="text-xs text-slate-500">{row._count.lines} lines</span>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}