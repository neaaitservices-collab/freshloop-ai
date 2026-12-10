'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { formatCad } from '@/lib/utils/money';
import type { RoleName } from '@/lib/utils/roles';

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
  errors: Array<{ line: number; error?: string }>;
  matches: Array<{ line: number; productName: string | null; matchSource: string | null }>;
};

function canManagePriceList(role: RoleName): boolean {
  return role === 'ADMIN' || role === 'STORE_MANAGER';
}

async function readFilePayload(file: File): Promise<{ fileName: string; csvText?: string; fileBase64?: string }> {
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.xlsx') || lower.endsWith('.xls')) {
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
  const manager = canManagePriceList(role);
  const [lists, setLists] = useState<PriceListSummary[]>([]);
  const [preview, setPreview] = useState<UploadPreview | null>(null);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [activating, setActivating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refreshLists = useCallback(async () => {
    if (!manager) {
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
  }, [manager, supplierId]);

  useEffect(() => {
    void refreshLists();
  }, [refreshLists]);

  const onFile = async (file: File | null) => {
    if (!file || !manager) return;
    if (file.size > 5 * 1024 * 1024) {
      setError('File must be 5 MB or smaller.');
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

  const activate = async (listId: string) => {
    setActivating(true);
    setError(null);
    try {
      const response = await fetch(`/api/admin/suppliers/${supplierId}/price-lists`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'activate', listId }),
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

  if (!manager) return null;

  const active = lists.find((row) => row.status === 'ACTIVE');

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
          <label className="min-h-11 cursor-pointer rounded-xl bg-emerald-400 px-4 py-2.5 text-center text-sm font-bold text-slate-950 hover:bg-emerald-300">
            {uploading ? 'Uploading…' : 'Upload CSV/XLSX'}
            <input
              type="file"
              accept=".csv,.xlsx,.xls,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              className="sr-only"
              disabled={uploading}
              onChange={(event) => void onFile(event.target.files?.[0] ?? null)}
            />
          </label>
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
                  Line {row.line}: {row.error}
                </li>
              ))}
            </ul>
          ) : null}
          <ul className="max-h-48 space-y-1 overflow-y-auto text-sm">
            {preview.list.lines.slice(0, 40).map((line) => (
              <li key={line.id} className="rounded-lg border border-slate-800 px-2 py-1.5">
                <span className="font-semibold text-white">{line.rawName}</span>
                <span className="text-slate-400"> · {formatCad(line.unitCost)}/{line.unit}</span>
                <span className="block text-xs text-slate-500">
                  {line.product?.name ? `Matched: ${line.product.name}` : 'Unmatched'}
                </span>
              </li>
            ))}
          </ul>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button
              type="button"
              variant="success"
              className="min-h-11 flex-1"
              disabled={activating}
              onClick={() => void activate(preview.list.id)}
            >
              {activating ? 'Activating…' : 'Activate list'}
            </Button>
            <Button type="button" variant="ghost" className="min-h-11 flex-1" onClick={() => setPreview(null)}>
              Dismiss
            </Button>
          </div>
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