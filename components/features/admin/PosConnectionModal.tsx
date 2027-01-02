'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { X } from 'lucide-react';
import { useRole } from '@/components/auth/RoleProvider';
import { Button } from '@/components/ui/Button';
import { ModalBody, ModalHeader, ModalShell } from '@/components/ui/layout';
import { canViewPosConnection } from '@/lib/domains/auth/roleVisibility';
import { formatPosSyncFailedSummary } from '@/lib/domains/pos/posSyncFailedSummary';
import { PosCatalogBulkImportActions } from '@/components/features/admin/PosCatalogBulkImportActions';
import {
  BundleRecipeEditorModal,
  loadBundleEditorRecords,
  type BundleEditorRecord,
} from '@/components/features/admin/BundleRecipeEditorModal';
import {
  shouldRenderBundleSuggestion,
  shouldShowSuggestedMatchRow,
} from '@/lib/domains/bundles/bundleSuggestionVisibility';

type UnmatchedRow = {
  id: string;
  externalItemId: string;
  externalName: string | null;
  externalSku: string | null;
};

type SuggestedRow = {
  matchId: string;
  externalItemId: string;
  externalName: string | null;
  externalSku: string | null;
  barcode: string | null;
  suggestions: { productId: string; name: string; score: number }[];
  bundleSuggestion?: { bundleId: string; name: string; componentCount: number } | null;
};

type BundleHit = { id: string; name: string; bundleSku: string; componentCount: number };

type MatchedBundleRow = {
  id: string;
  externalItemId: string;
  externalName: string | null;
  externalSku: string | null;
  bundleId: string;
  bundleName: string;
};

type PosStatus = {
  activeProducts?: number;
  square: {
    status: string;
    connected: boolean;
    lastSyncedLabel: string | null;
    merchantId: string | null;
    salesSyncFrom: string | null;
    salesSyncFromLabel: string | null;
    tokenExpiresAt?: string | null;
    tokenExpiresLabel?: string | null;
    tokenExpiringSoon?: boolean;
    tokenExpired?: boolean;
    lastSyncError?: string | null;
    lastSyncErrorAt?: string | null;
    lastSyncErrorLabel?: string | null;
  };
  comingSoon: readonly string[];
  unmatched: UnmatchedRow[];
  suggestedMatches: SuggestedRow[];
  matchedBundles?: MatchedBundleRow[];
};

type CatalogHit = { id: string; name: string; barcode: string | null };

export interface PosConnectionModalProps {
  isOpen: boolean;
  onClose: () => void;
}

function BundleSuggestionApprove({
  matchId,
  suggestion,
  onApprove,
}: {
  matchId: string;
  suggestion: { bundleId: string; name: string; componentCount: number };
  onApprove: (matchId: string, bundleId: string) => Promise<void>;
}) {
  return (
    <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-950/60 px-2 py-1.5">
      <span className="text-sm text-slate-200">
        Bundle: {suggestion.name}{' '}
        <span className="font-mono text-xs text-slate-500">
          {suggestion.componentCount} components
        </span>
      </span>
      <button
        type="button"
        className="min-h-11 rounded-lg px-2 text-xs font-bold text-emerald-300 hover:bg-slate-800"
        onClick={() => void onApprove(matchId, suggestion.bundleId)}
      >
        Approve
      </button>
    </div>
  );
}

export function PosConnectionModal({ isOpen, onClose }: PosConnectionModalProps) {
  const router = useRouter();
  const { activeUser, loading: roleLoading } = useRole();
  const allowed = Boolean(activeUser && canViewPosConnection(activeUser.role));
  const [status, setStatus] = useState<PosStatus | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [syncFailedSummary, setSyncFailedSummary] = useState<string | null>(null);
  const [catalogSyncing, setCatalogSyncing] = useState(false);
  const [catalogSyncSummary, setCatalogSyncSummary] = useState<string | null>(null);
  const [catalogPreviewTotal, setCatalogPreviewTotal] = useState<number | undefined>(undefined);
  const [salesSyncSummary, setSalesSyncSummary] = useState<string | null>(null);
  const [salesSyncFromInput, setSalesSyncFromInput] = useState('');
  const [picker, setPicker] = useState<Record<string, { query: string; hits: CatalogHit[] }>>({});
  const [matchMode, setMatchMode] = useState<Record<string, 'product' | 'bundle'>>({});
  const [bundles, setBundles] = useState<BundleHit[]>([]);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [bundleEditorOpen, setBundleEditorOpen] = useState(false);
  const [bundleEditorStart, setBundleEditorStart] = useState<'list' | 'create'>('list');
  const [bundleEditorOriginMatchId, setBundleEditorOriginMatchId] = useState<string | null>(null);
  const [bundleEditorRows, setBundleEditorRows] = useState<BundleEditorRecord[]>([]);
  const [bundleEditorLoading, setBundleEditorLoading] = useState(false);
  const [preselectedBundle, setPreselectedBundle] = useState<Record<string, string>>({});

  const refresh = useCallback(async () => {
    if (!allowed) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/admin/pos/status', { cache: 'no-store' });
      const json = (await res.json()) as PosStatus & { success?: boolean; error?: string };
      if (!res.ok) throw new Error(json.error ?? 'Could not load POS status.');
      setStatus(json);
      const bundleRes = await fetch('/api/admin/pos/matches?bundles=1', { cache: 'no-store' });
      if (bundleRes.ok) {
        const bundleJson = (await bundleRes.json()) as { bundles?: BundleHit[] };
        setBundles(bundleJson.bundles ?? []);
      }
      const from = json.square?.salesSyncFrom;
      if (from) {
        const { salesSyncFromToDatetimeLocal } = await import('@/lib/domains/pos/salesSyncFromLocal');
        setSalesSyncFromInput(salesSyncFromToDatetimeLocal(from));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load POS status.');
    } finally {
      setLoading(false);
    }
  }, [allowed]);

  useEffect(() => {
    if (!isOpen || roleLoading || !allowed) return;
    void refresh();
  }, [isOpen, roleLoading, allowed, refresh]);

  async function runCatalogSync(dryRun: boolean) {
    setCatalogSyncing(true);
    setError(null);
    if (!dryRun) setCatalogSyncSummary(null);
    try {
      const res = await fetch('/api/admin/pos/catalog/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dryRun }),
      });
      const json = (await res.json()) as {
        error?: string;
        created?: number;
        updated?: number;
        alreadyLinked?: number;
        skipped?: number;
        needReview?: number;
        totalPosItems?: number;
        conflicts?: { externalItemId: string; name: string; reason: string }[];
        dryRun?: boolean;
      };
      if (!res.ok) throw new Error(json.error ?? 'Catalog sync failed.');
      const summary = `${json.created ?? 0} created · ${json.updated ?? 0} linked/updated · ${json.alreadyLinked ?? 0} already linked · ${json.needReview ?? 0} need review · ${json.conflicts?.length ?? 0} conflicts`;
      if (dryRun) {
        setCatalogPreviewTotal(json.totalPosItems);
        setCatalogSyncSummary(`Preview: ${summary}`);
      } else {
        setCatalogSyncSummary(summary);
        await refresh();
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Catalog sync failed.');
    } finally {
      setCatalogSyncing(false);
    }
  }

  const runDisconnect = async () => {
    setDisconnecting(true);
    setError(null);
    try {
      const res = await fetch('/api/admin/pos/square/disconnect', { method: 'POST' });
      const json = (await res.json().catch(() => null)) as { success?: boolean; error?: string } | null;
      if (!res.ok || json?.success === false) {
        setError(json?.error || 'Could not disconnect Square.');
        return;
      }
      setConfirmDisconnect(false);
      await refresh();
    } catch {
      setError('Could not disconnect Square.');
    } finally {
      setDisconnecting(false);
    }
  };

  async function runSync() {
    setSyncing(true);
    setError(null);
    setSyncFailedSummary(null);
    try {
      const res = await fetch('/api/admin/pos/sync', { method: 'POST' });
      const json = (await res.json()) as {
        error?: string;
        skippedBeforeCutoff?: number;
        failed?: { externalOrderId: string; externalLineId: string; message: string }[];
      };
      if (!res.ok) throw new Error(json.error ?? 'Sync failed.');
      const skipped = json.skippedBeforeCutoff ?? 0;
      setSalesSyncSummary(
        skipped > 0 ? `${skipped} skipped (before sync start)` : 'Sales sync complete.'
      );
      const failedSummary = formatPosSyncFailedSummary(json.failed ?? []);
      if (failedSummary) setSyncFailedSummary(failedSummary);
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Sync failed.');
    } finally {
      setSyncing(false);
    }
  }

  async function searchProducts(matchId: string, query: string) {
    setPicker((prev) => ({ ...prev, [matchId]: { query, hits: prev[matchId]?.hits ?? [] } }));
    if (!query.trim()) return;
    const res = await fetch(`/api/inventory/catalog-search?q=${encodeURIComponent(query.trim())}`, {
      cache: 'no-store',
    });
    const json = (await res.json()) as { products?: CatalogHit[] };
    setPicker((prev) => ({
      ...prev,
      [matchId]: { query, hits: json.products ?? [] },
    }));
  }

  async function saveMatch(matchId: string, productId: string, posBarcode?: string | null) {
    const res = await fetch('/api/admin/pos/matches', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ matchId, productId, posBarcode: posBarcode ?? undefined }),
    });
    const json = (await res.json()) as { error?: string; barcodeConflict?: boolean };
    if (!res.ok) throw new Error(json.error ?? 'Could not save match.');
    if (json.barcodeConflict) {
      setError('Barcode already assigned to another catalog item.');
    }
    await refresh();
  }

  async function saveBundleMatch(matchId: string, bundleId: string) {
    const res = await fetch('/api/admin/pos/matches', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ matchId, bundleId }),
    });
    const json = (await res.json()) as { error?: string };
    if (!res.ok) throw new Error(json.error ?? 'Could not save match.');
    await refresh();
  }

  async function createCatalogFromPos(matchId: string) {
    const res = await fetch('/api/admin/pos/matches', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ matchId }),
    });
    const json = (await res.json()) as { error?: string };
    if (!res.ok) throw new Error(json.error ?? 'Could not create catalog item.');
    await refresh();
  }

  async function saveSalesSyncFrom() {
    if (!salesSyncFromInput) return;
    const { datetimeLocalToSalesSyncFromIso } = await import('@/lib/domains/pos/salesSyncFromLocal');
    const res = await fetch('/api/admin/pos/connection', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ salesSyncFrom: datetimeLocalToSalesSyncFromIso(salesSyncFromInput) }),
    });
    const json = (await res.json()) as { error?: string };
    if (!res.ok) throw new Error(json.error ?? 'Could not save sync start date.');
    await refresh();
  }

  async function reloadPickerBundles() {
    const bundleRes = await fetch('/api/admin/pos/matches?bundles=1', { cache: 'no-store' });
    if (bundleRes.ok) {
      const bundleJson = (await bundleRes.json()) as { bundles?: BundleHit[] };
      setBundles(bundleJson.bundles ?? []);
    }
  }

  async function reloadBundleEditorRows() {
    setBundleEditorLoading(true);
    try {
      setBundleEditorRows(await loadBundleEditorRecords());
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load FreshLoop bundles.');
    } finally {
      setBundleEditorLoading(false);
    }
  }

  async function openBundleEditor(start: 'list' | 'create', originMatchId: string | null) {
    setBundleEditorStart(start);
    setBundleEditorOriginMatchId(originMatchId);
    setBundleEditorOpen(true);
    await reloadBundleEditorRows();
  }

  async function handleBundleEditorSaved(bundle: BundleEditorRecord, created: boolean) {
    await reloadPickerBundles();
    if (created && bundleEditorOriginMatchId) {
      setMatchMode((prev) => ({ ...prev, [bundleEditorOriginMatchId]: 'bundle' }));
      setPreselectedBundle((prev) => ({ ...prev, [bundleEditorOriginMatchId]: bundle.id }));
    }
  }

  const square = status?.square;

  return (
    <ModalShell
      open={isOpen}
      onClose={onClose}
      width="lg"
      panelClassName="flex max-h-[92vh] flex-col border-slate-800 bg-slate-950"
      labelledBy="pos-connection-modal-title"
    >
      <ModalHeader className="shrink-0 border-slate-800 px-4 py-3 sm:px-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-widest text-slate-500">Settings</p>
            <h2 id="pos-connection-modal-title" className="text-lg font-black text-white">
              Connect your POS
            </h2>
            <p className="mt-1 text-sm text-slate-400">Square live sync · Toronto (CAD)</p>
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
      <ModalBody className="min-h-0 flex-1 overflow-y-auto px-4 pb-5 pt-2 sm:px-5">
        {roleLoading ? <p className="text-sm text-slate-400">Loading…</p> : null}
        {!roleLoading && !allowed ? (
          <p className="text-sm text-slate-400">Admin only</p>
        ) : null}
        {allowed ? (
          <>
        {error ? (
          <p className="mb-4 rounded-xl border border-rose-500/40 bg-rose-950/40 px-3 py-2 text-sm text-rose-200">
            {error}
          </p>
        ) : null}
        {syncFailedSummary ? (
          <p
            className="mb-4 rounded-xl border border-amber-500/40 bg-amber-950/40 px-3 py-2 text-sm text-amber-100"
            role="alert"
          >
            {syncFailedSummary}
          </p>
        ) : null}
        {salesSyncSummary ? (
          <p
            className="mb-4 rounded-xl border border-sky-500/35 bg-sky-950/35 px-3 py-2 text-sm text-sky-100"
            role="status"
          >
            {salesSyncSummary}
          </p>
        ) : null}
        {catalogSyncSummary ? (
          <p
            className="mb-4 rounded-xl border border-emerald-500/35 bg-emerald-950/35 px-3 py-2 text-sm text-emerald-100"
            role="status"
          >
            {catalogSyncSummary}
          </p>
        ) : null}
        {square?.connected ? (
          <PosCatalogBulkImportActions
            mode="import_all"
            squareConnected={Boolean(square?.connected)}
            activeProducts={status?.activeProducts ?? 0}
            totalPosItems={catalogPreviewTotal}
            onDone={refresh}
          />
        ) : null}

        <div className="space-y-4">
          <article className="rounded-xl border border-slate-700 bg-slate-950/60 p-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h3 className="text-base font-bold text-white">Square</h3>
                <p className="mt-1 text-sm text-slate-400">
                  {square?.connected
                    ? `Connected${square.merchantId ? ` · ${square.merchantId}` : ''}`
                    : 'Read-only catalog and order sync (sandbox or production).'}
                </p>
                {square?.lastSyncedLabel ? (
                  <p className="mt-1 font-mono text-xs text-slate-500">
                    Last sync (Toronto): {square.lastSyncedLabel}
                  </p>
                ) : null}
                {square?.connected &&
                (square.lastSyncError || square.tokenExpiringSoon || square.tokenExpired) ? (
                  <div
                    role="alert"
                    className={`mt-3 rounded-xl border px-3 py-2 text-sm ${
                      square.lastSyncError || square.tokenExpired
                        ? 'border-rose-500/40 bg-rose-950/40 text-rose-200'
                        : 'border-amber-500/40 bg-amber-950/40 text-amber-100'
                    }`}
                  >
                    {square.lastSyncError ? (
                      <p>
                        Last Square sync failed: {square.lastSyncError}
                        {square.lastSyncErrorLabel ? ` ${square.lastSyncErrorLabel} (Toronto)` : ''}
                      </p>
                    ) : null}
                    {square.tokenExpired ? (
                      <p className={square.lastSyncError ? 'mt-1' : undefined}>
                        Square token expired on {square.tokenExpiresLabel} (Toronto). Reconnect to
                        resume syncing.
                      </p>
                    ) : square.tokenExpiringSoon ? (
                      <p className={square.lastSyncError ? 'mt-1' : undefined}>
                        Square token expires on {square.tokenExpiresLabel} (Toronto). Reconnect
                        before expiry to avoid sync interruption.
                      </p>
                    ) : null}
                    <div className="mt-2">
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={() => {
                          router.push('/api/admin/pos/square/connect');
                        }}
                      >
                        Reconnect Square
                      </Button>
                    </div>
                  </div>
                ) : null}
                {square?.connected ? (
                  <div className="mt-3 space-y-2">
                    <label className="block text-[11px] font-bold uppercase tracking-wide text-slate-500">
                      Sync sales from
                    </label>
                    <div className="flex flex-wrap gap-2">
                      <input
                        type="datetime-local"
                        className="min-h-11 rounded-lg border border-slate-700 bg-slate-950 px-3 text-sm text-white"
                        aria-label="Sync sales from"
                        value={salesSyncFromInput}
                        onChange={(e) => setSalesSyncFromInput(e.target.value)}
                      />
                      <Button type="button" variant="secondary" onClick={() => void saveSalesSyncFrom()}>
                        Save
                      </Button>
                    </div>
                    {square.salesSyncFromLabel ? (
                      <p className="text-xs text-slate-500">
                        Orders before {square.salesSyncFromLabel} (Toronto) are ignored.
                      </p>
                    ) : null}
                  </div>
                ) : null}
              </div>
              <div className="flex flex-wrap gap-2">
                {square?.connected ? (
                  <>
                    <Button type="button" variant="secondary" disabled={syncing} onClick={() => void runSync()}>
                      {syncing ? 'Syncing…' : 'Sync sales'}
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={catalogSyncing}
                      onClick={() => void runCatalogSync(false)}
                    >
                      {catalogSyncing ? 'Syncing catalog…' : 'Sync POS catalog'}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      disabled={catalogSyncing}
                      onClick={() => void runCatalogSync(true)}
                    >
                      Preview catalog
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={() => void openBundleEditor('list', null)}
                    >
                      Bundles
                    </Button>
                    {confirmDisconnect ? (
                      <span className="flex flex-wrap items-center gap-2 text-xs font-bold text-slate-300">
                        <span>Disconnect Square?</span>
                        <Button
                          type="button"
                          variant="secondary"
                          disabled={disconnecting || catalogSyncing}
                          onClick={() => void runDisconnect()}
                        >
                          {disconnecting ? 'Disconnecting…' : 'Confirm disconnect'}
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          disabled={disconnecting}
                          onClick={() => setConfirmDisconnect(false)}
                        >
                          Cancel
                        </Button>
                      </span>
                    ) : (
                      <Button type="button" variant="ghost" onClick={() => setConfirmDisconnect(true)}>
                        Disconnect
                      </Button>
                    )}
                  </>
                ) : (
                  <>
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={() => void openBundleEditor('list', null)}
                    >
                      Bundles
                    </Button>
                    <Button
                      type="button"
                      variant="primary"
                      onClick={() => {
                        router.push('/api/admin/pos/square/connect');
                      }}
                    >
                      Connect Square
                    </Button>
                  </>
                )}
              </div>
            </div>
          </article>

          {status?.comingSoon.map((name) => (
            <article
              key={name}
              className="rounded-xl border border-dashed border-slate-800 bg-slate-950/30 px-4 py-3 text-sm text-slate-500"
            >
              {name.charAt(0) + name.slice(1).toLowerCase()} — Coming soon
            </article>
          ))}

          <section>
            <h3 className="text-sm font-bold text-slate-200">Review suggested matches</h3>
            <p className="mt-1 text-xs text-slate-500">
              Name suggestions never auto-link. Approve a match, merge duplicates, create a new catalog SKU,
              or skip.
            </p>
            <PosCatalogBulkImportActions
              mode="create_unmatched"
              squareConnected={Boolean(square?.connected)}
              activeProducts={status?.activeProducts ?? 0}
              totalPosItems={catalogPreviewTotal}
              onDone={refresh}
            />
            <ul className="mt-3 max-h-72 space-y-3 overflow-y-auto">
              {(status?.suggestedMatches ?? [])
                .filter((row) => shouldShowSuggestedMatchRow(row))
                .map((row) => (
                  <li key={row.matchId} className="rounded-lg border border-slate-800 bg-slate-900/50 p-3">
                    <p className="truncate text-sm font-semibold text-white">
                      {row.externalName ?? row.externalItemId}
                    </p>
                    <p className="font-mono text-xs text-slate-500">
                      Barcode {row.barcode ?? row.externalSku ?? '—'}
                    </p>
                    {shouldRenderBundleSuggestion(row.bundleSuggestion) && row.bundleSuggestion ? (
                      <BundleSuggestionApprove
                        matchId={row.matchId}
                        suggestion={row.bundleSuggestion}
                        onApprove={saveBundleMatch}
                      />
                    ) : null}
                    <ul className="mt-2 space-y-1">
                      {row.suggestions.map((hit) => (
                        <li
                          key={hit.productId}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-950/60 px-2 py-1.5"
                        >
                          <span className="text-sm text-slate-200">
                            {hit.name}{' '}
                            <span className="font-mono text-xs text-slate-500">
                              {(hit.score * 100).toFixed(0)}%
                            </span>
                          </span>
                          <div className="flex flex-wrap gap-1">
                            <button
                              type="button"
                              className="min-h-11 rounded-lg px-2 text-xs font-bold text-emerald-300 hover:bg-slate-800"
                              onClick={() =>
                                void saveMatch(row.matchId, hit.productId, row.barcode)
                              }
                            >
                              Approve
                            </button>
                          </div>
                        </li>
                      ))}
                    </ul>
                    <div className="mt-2 flex flex-wrap gap-2">
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={() => void createCatalogFromPos(row.matchId)}
                      >
                        Create new
                      </Button>
                    </div>
                  </li>
                ))}
            </ul>
          </section>

          <section>
            <h3 className="text-sm font-bold text-slate-200">Unmatched POS items</h3>
            <p className="mt-1 text-xs text-slate-500">
              Unmatched lines are never posted to the ledger. Map each item to a catalog product, then sync again.
            </p>
            {loading ? <p className="mt-3 text-sm text-slate-400">Loading…</p> : null}
            <ul className="mt-3 max-h-64 space-y-3 overflow-y-auto">
              {(status?.unmatched ?? []).map((row) => (
                <li key={row.id} className="rounded-lg border border-slate-800 bg-slate-900/50 p-3">
                  <p className="truncate text-sm font-semibold text-white">
                    {row.externalName ?? row.externalItemId}
                  </p>
                  <p className="font-mono text-xs text-slate-500">
                    SKU {row.externalSku ?? '—'} · {row.externalItemId}
                  </p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <button
                      type="button"
                      className={`min-h-11 rounded-lg px-2 text-xs font-bold ${
                        (matchMode[row.id] ?? 'product') === 'product'
                          ? 'bg-slate-800 text-white'
                          : 'text-slate-400 hover:bg-slate-800'
                      }`}
                      onClick={() => setMatchMode((prev) => ({ ...prev, [row.id]: 'product' }))}
                    >
                      Product
                    </button>
                    <button
                      type="button"
                      className={`min-h-11 rounded-lg px-2 text-xs font-bold ${
                        matchMode[row.id] === 'bundle'
                          ? 'bg-slate-800 text-white'
                          : 'text-slate-400 hover:bg-slate-800'
                      }`}
                      onClick={() => setMatchMode((prev) => ({ ...prev, [row.id]: 'bundle' }))}
                    >
                      Bundle
                    </button>
                  </div>
                  <input
                    type="search"
                    className="mt-2 min-h-11 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 text-sm text-white"
                    aria-label="Search catalog"
                    placeholder="Search catalog"
                    value={picker[row.id]?.query ?? ''}
                    onChange={(e) => {
                      const query = e.target.value;
                      if (matchMode[row.id] === 'bundle') {
                        setPicker((prev) => ({
                          ...prev,
                          [row.id]: { query, hits: prev[row.id]?.hits ?? [] },
                        }));
                        return;
                      }
                      void searchProducts(row.id, query);
                    }}
                  />
                  {matchMode[row.id] === 'bundle' ? (
                    <>
                    <ul className="mt-2 max-h-40 space-y-1 overflow-y-auto">
                      {bundles
                        .filter((hit) => {
                          const query = (picker[row.id]?.query ?? '').trim().toLowerCase();
                          if (!query) return true;
                          return (
                            hit.name.toLowerCase().includes(query) ||
                            hit.bundleSku.toLowerCase().includes(query)
                          );
                        })
                        .map((hit) => {
                          const preselected = preselectedBundle[row.id] === hit.id;
                          return (
                        <li key={hit.id}>
                          {preselected ? (
                            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-950/60 px-2 py-1.5">
                              <span className="text-sm text-emerald-300">
                                {hit.name}
                                <span className="ml-2 font-mono text-xs text-slate-500">
                                  {hit.componentCount} components
                                </span>
                              </span>
                              <button
                                type="button"
                                className="min-h-11 rounded-lg px-2 text-xs font-bold text-emerald-300 hover:bg-slate-800"
                                onClick={() => void saveBundleMatch(row.id, hit.id)}
                              >
                                Approve
                              </button>
                            </div>
                          ) : (
                          <button
                            type="button"
                            className="min-h-11 w-full rounded-lg px-2 text-left text-sm text-emerald-300 hover:bg-slate-800"
                            onClick={() => void saveBundleMatch(row.id, hit.id)}
                          >
                            {hit.name}
                            <span className="ml-2 font-mono text-xs text-slate-500">
                              {hit.componentCount} components
                            </span>
                          </button>
                          )}
                        </li>
                          );
                        })}
                    </ul>
                    <div className="mt-2 flex flex-wrap gap-2">
                      <button
                        type="button"
                        className="min-h-11 rounded-lg px-2 text-xs font-bold text-emerald-300 hover:bg-slate-800"
                        onClick={() => void openBundleEditor('create', row.id)}
                      >
                        + New bundle
                      </button>
                      <button
                        type="button"
                        className="min-h-11 rounded-lg px-2 text-xs font-bold text-slate-300 hover:bg-slate-800"
                        onClick={() => void openBundleEditor('list', row.id)}
                      >
                        Edit bundles
                      </button>
                    </div>
                    </>
                  ) : (
                    <>
                  <ul className="mt-2 space-y-1">
                    {(picker[row.id]?.hits ?? []).slice(0, 5).map((hit) => (
                      <li key={hit.id}>
                        <button
                          type="button"
                          className="min-h-11 w-full rounded-lg px-2 text-left text-sm text-emerald-300 hover:bg-slate-800"
                          onClick={() => void saveMatch(row.id, hit.id)}
                        >
                          {hit.name}
                          {hit.barcode ? (
                            <span className="ml-2 font-mono text-xs text-slate-500">{hit.barcode}</span>
                          ) : null}
                        </button>
                      </li>
                    ))}
                  </ul>
                    </>
                  )}
                </li>
              ))}
              {!loading && (status?.unmatched?.length ?? 0) === 0 ? (
                <li className="text-sm text-slate-500">No unmatched items.</li>
              ) : null}
            </ul>
            {(status?.matchedBundles ?? []).length > 0 ? (
              <ul className="mt-3 space-y-2">
                {(status?.matchedBundles ?? []).map((row) => (
                  <li key={row.id} className="rounded-lg border border-slate-800 bg-slate-900/50 p-3">
                    <p className="truncate text-sm font-semibold text-white">
                      {row.externalName ?? row.externalItemId}
                    </p>
                    <p className="text-sm text-emerald-300">Bundle: {row.bundleName}</p>
                  </li>
                ))}
              </ul>
            ) : null}
          </section>
        </div>
          </>
        ) : null}
      </ModalBody>
      <BundleRecipeEditorModal
        open={bundleEditorOpen}
        start={bundleEditorStart}
        bundles={bundleEditorRows}
        loading={bundleEditorLoading}
        onClose={() => setBundleEditorOpen(false)}
        onReload={reloadBundleEditorRows}
        onSaved={handleBundleEditorSaved}
      />
    </ModalShell>
  );
}