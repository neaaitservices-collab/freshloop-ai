'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { ArrowRightLeft, Loader2, RefreshCw } from 'lucide-react';
import { formatCad } from '@/lib/utils/money';

type DuplicateGroup = {
  primaryId: string;
  primaryName: string;
  matchScore: number;
  matchReasons?: Array<'normalized_name' | 'supplier_code'>;
  members: Array<{ id: string; name: string; onHand: number; unitCost: number }>;
};

function money(cost: number): string {
  return formatCad(cost);
}

export function CatalogDuplicateMergePanel({ onMerged }: { onMerged?: () => void }) {
  const [groups, setGroups] = useState<DuplicateGroup[] | null>(null);
  const [primaryByGroup, setPrimaryByGroup] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [mergingId, setMergingId] = useState<string | null>(null);
  const [dismissingId, setDismissingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/admin/catalog/duplicates', { cache: 'no-store' });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Could not load duplicate groups.');
      }
      const nextGroups: DuplicateGroup[] = Array.isArray(json.groups) ? json.groups : [];
      setGroups(nextGroups);
      setPrimaryByGroup((current) => {
        const seeded = { ...current };
        for (const group of nextGroups) {
          if (!seeded[group.primaryId]) seeded[group.primaryId] = group.primaryId;
        }
        return seeded;
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load duplicates.');
      setGroups([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const combineGroup = async (group: DuplicateGroup) => {
    const primaryId = primaryByGroup[group.primaryId] ?? group.primaryId;
    const primary = group.members.find((m) => m.id === primaryId) ?? group.members[0];
    if (!primary) return;
    const mergeProductIds = group.members.filter((m) => m.id !== primaryId).map((m) => m.id);
  const losers = group.members.filter((m) => m.id !== primaryId);
    if (mergeProductIds.length === 0) return;

    const confirmLines = [
      `Keep: ${primary.name} · ${primary.onHand.toFixed(2)} on hand · ${money(primary.unitCost)} avg cost`,
      ...losers.map(
        (row) => `Merge away: ${row.name} · ${row.onHand.toFixed(2)} on hand · ${money(row.unitCost)} avg cost`
      ),
      '',
      'Stock moves through ledger transfer entries. Supplier codes and barcodes relink to the surviving SKU. The duplicate row is archived.',
    ];

    if (!window.confirm(confirmLines.join('\n'))) return;

    setMergingId(primaryId);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch('/api/admin/catalog/merge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ primaryId, mergeProductIds }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || json.message || 'Could not merge SKUs.');
      }
      const moved = Number(json.unitsMoved ?? 0);
      setMessage(
        moved > 0
          ? `Merged into "${primary.name}" and moved ${moved.toFixed(2)} units through the ledger.`
          : `Merged into "${primary.name}"; duplicate SKUs archived.`
      );
      await load();
      onMerged?.();
      window.dispatchEvent(new CustomEvent('freshloop-inventory-updated'));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not merge SKUs.');
    } finally {
      setMergingId(null);
    }
  };

  const keepGroupSeparate = async (group: DuplicateGroup) => {
    const productIds = group.members.map((m) => m.id);
    if (productIds.length < 2) return;

    setDismissingId(group.primaryId);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch('/api/admin/catalog/duplicates/dismiss', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ productIds }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Could not keep these SKUs separate.');
      }
      setGroups((current) => (current ?? []).filter((g) => g.primaryId !== group.primaryId));
      setMessage('Kept separate. These SKUs will not be suggested as duplicates again.');
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not keep these SKUs separate.');
    } finally {
      setDismissingId(null);
    }
  };

  if (groups !== null && groups.length === 0 && !loading && !error) {
    return null;
  }

  return (
    <div className="rounded-2xl border border-amber-500/30 bg-amber-950/20 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-amber-300/90">
            Duplicate SKU cleanup
          </p>
          <p className="mt-1 text-sm text-slate-300">
            Same item under different invoice names or supplier codes. Pick the surviving SKU, then merge — stock
            transfers through the ledger (no direct quantity edits).
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-bold text-slate-200 hover:bg-slate-800 disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {error ? <p className="mt-3 text-xs text-rose-300">{error}</p> : null}
      {message ? <p className="mt-3 text-xs text-emerald-300">{message}</p> : null}

      {loading && groups === null ? (
        <p className="mt-3 flex items-center gap-2 text-xs text-slate-400">
          <Loader2 className="h-4 w-4 animate-spin" />
          Scanning catalog…
        </p>
      ) : null}

      {groups && groups.length > 0 ? (
        <ul className="mt-4 space-y-3">
          {groups.map((group) => {
            const selectedPrimary = primaryByGroup[group.primaryId] ?? group.primaryId;
            const losers = group.members.filter((m) => m.id !== selectedPrimary);
            const reasons = group.matchReasons?.length
              ? group.matchReasons.map((r) => (r === 'supplier_code' ? 'supplier code' : 'normalized name')).join(' · ')
              : 'normalized name';
            return (
              <li
                key={group.primaryId}
                className="rounded-xl border border-slate-800 bg-slate-950/60 p-3"
              >
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-black text-white">Surviving SKU</p>
                    <ul className="mt-2 space-y-2">
                      {group.members.map((m) => (
                        <li key={m.id} className="flex flex-wrap items-center gap-2 text-xs text-slate-300">
                          <label className="inline-flex min-h-11 items-center gap-2">
                            <input
                              type="radio"
                              name={`primary-${group.primaryId}`}
                              checked={selectedPrimary === m.id}
                              onChange={() =>
                                setPrimaryByGroup((current) => ({ ...current, [group.primaryId]: m.id }))
                              }
                            />
                            <span className="font-semibold text-slate-100">{m.name}</span>
                          </label>
                          <span className="font-mono tabular-nums text-amber-300/90">
                            {m.onHand} on hand · {money(m.unitCost)}
                          </span>
                        </li>
                      ))}
                    </ul>
                    <p className="mt-2 text-[11px] text-slate-500">
                      Match {group.matchScore}% · {reasons} · {group.members.length} SKUs
                    </p>
                    {losers.length > 0 ? (
                      <p className="mt-1 text-[11px] text-slate-400">
                        Merging {losers.length} duplicate row{losers.length === 1 ? '' : 's'} into the selected SKU.
                      </p>
                    ) : null}
                  </div>
                  <div className="flex shrink-0 flex-col gap-2">
                    <button
                      type="button"
                      disabled={
                        mergingId === selectedPrimary ||
                        losers.length === 0 ||
                        dismissingId === group.primaryId
                      }
                      onClick={() => void combineGroup({ ...group, primaryId: selectedPrimary })}
                      className="inline-flex items-center justify-center gap-2 rounded-xl bg-amber-500/90 px-4 py-2.5 text-xs font-extrabold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
                    >
                      {mergingId === selectedPrimary ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <ArrowRightLeft className="h-4 w-4" />
                      )}
                      Merge
                    </button>
                    <button
                      type="button"
                      disabled={dismissingId === group.primaryId || mergingId === selectedPrimary}
                      onClick={() => void keepGroupSeparate(group)}
                      className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-700 bg-slate-900 px-4 py-2.5 text-xs font-bold text-slate-200 hover:bg-slate-800 disabled:opacity-50"
                    >
                      {dismissingId === group.primaryId ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : null}
                      Keep separate
                    </button>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}