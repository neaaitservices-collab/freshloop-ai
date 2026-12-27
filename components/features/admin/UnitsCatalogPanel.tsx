'use client';

import { useCallback, useEffect, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { useRole } from '@/components/auth/RoleProvider';
import { canEditSharedCatalogSubject } from '@/lib/auth/sharedCatalogAccess';
import { DashboardCard } from '@/components/features/admin/DashboardCard';
import type { UnitDimension } from '@prisma/client';

type UnitRow = {
  id: string;
  name: string;
  abbreviation: string;
  dimension: UnitDimension;
  factorToBase: number;
  archived: boolean;
};

const DIMENSIONS: UnitDimension[] = ['weight', 'volume', 'count', 'container'];

export function UnitsCatalogPanel() {
  const { activeUser } = useRole();
  const canEdit =
    activeUser != null
      ? canEditSharedCatalogSubject({
          role: activeUser.role,
          extraRoles: activeUser.extraRoles ?? [],
        })
      : false;
  const [units, setUnits] = useState<UnitRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [draft, setDraft] = useState({
    name: '',
    abbreviation: '',
    dimension: 'count' as UnitDimension,
    factorToBase: '1',
  });

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await fetch('/api/admin/units', { cache: 'no-store' });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setError(json.error || 'Units could not be loaded.');
        return;
      }
      setUnits(json.units as UnitRow[]);
    } catch {
      setError('Units could not be loaded.');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const createUnit = async () => {
    setMessage(null);
    setError(null);
    const factor = Number(draft.factorToBase);
    const res = await fetch('/api/admin/units', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: draft.name,
        abbreviation: draft.abbreviation,
        dimension: draft.dimension,
        factorToBase: factor,
      }),
    });
    const json = await res.json();
    if (!res.ok || !json.success) {
      setError(json.error || 'Unit could not be created.');
      return;
    }
    setMessage(`Added ${draft.abbreviation}.`);
    setDraft({ name: '', abbreviation: '', dimension: 'count', factorToBase: '1' });
    await load();
  };

  const archiveUnit = async (unitId: string) => {
    setMessage(null);
    setError(null);
    const res = await fetch('/api/admin/units', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ unitId, archive: true }),
    });
    const json = await res.json();
    if (!res.ok || !json.success) {
      setError(json.error || 'Unit could not be archived.');
      return;
    }
    setMessage('Unit archived.');
    await load();
  };

  const deleteUnit = async (unitId: string) => {
    setMessage(null);
    setError(null);
    setDeletingId(unitId);
    try {
      const res = await fetch(`/api/admin/units/${unitId}`, { method: 'DELETE' });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setError(json.error || 'Unit could not be deleted.');
        return;
      }
      setMessage('Unit deleted.');
      setConfirmDeleteId(null);
      await load();
    } catch {
      setError('Unit could not be deleted.');
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <DashboardCard className="p-4" aria-label="Unit catalog">
      <h2 className="text-base font-black text-slate-50">Unit catalog</h2>
      <p className="mt-1 text-xs text-slate-400">
        Receiving, pricing, and invoice pickers share this list. Editing a factor does not change posted
        ledger cases.
      </p>
      {error ? <p className="mt-3 text-sm text-rose-300">{error}</p> : null}
      {message ? <p className="mt-3 text-sm text-emerald-300">{message}</p> : null}
      {!canEdit ? (
        <p className="mt-3 text-xs text-slate-500">View only — only an admin or inventory manager can edit units.</p>
      ) : null}
      {canEdit ? (
      <>
      <div className="mt-4 grid gap-2 sm:grid-cols-4">
        <input
          className="min-h-11 rounded-lg border border-slate-700 bg-slate-950 px-3 text-sm"
          aria-label="Name"
          placeholder="Name"
          value={draft.name}
          onChange={(event) => setDraft((row) => ({ ...row, name: event.target.value }))}
        />
        <input
          className="min-h-11 rounded-lg border border-slate-700 bg-slate-950 px-3 text-sm"
          aria-label="Abbrev"
          placeholder="Abbrev"
          value={draft.abbreviation}
          onChange={(event) => setDraft((row) => ({ ...row, abbreviation: event.target.value }))}
        />
        <select
          className="min-h-11 rounded-lg border border-slate-700 bg-slate-950 px-3 text-sm"
          aria-label="Dimension"
          value={draft.dimension}
          onChange={(event) =>
            setDraft((row) => ({ ...row, dimension: event.target.value as UnitDimension }))
          }
        >
          {DIMENSIONS.map((dimension) => (
            <option key={dimension} value={dimension}>
              {dimension}
            </option>
          ))}
        </select>
        <input
          className="min-h-11 rounded-lg border border-slate-700 bg-slate-950 px-3 text-sm font-mono"
          aria-label="Factor to base"
          placeholder="Factor to base"
          value={draft.factorToBase}
          onChange={(event) => setDraft((row) => ({ ...row, factorToBase: event.target.value }))}
        />
      </div>
      <button
        type="button"
        className="mt-3 min-h-11 rounded-xl bg-emerald-500 px-4 text-sm font-black text-slate-950"
        onClick={() => void createUnit()}
      >
        Add unit
      </button>
      </>
      ) : null}
      <details className="group mt-4 rounded-xl border border-slate-800 bg-slate-950/50">
        <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 px-4 py-2 marker:content-none [&::-webkit-details-marker]:hidden">
          <span className="text-sm font-black text-slate-100">
            Units ({units?.length ?? 0})
          </span>
          <ChevronDown
            className="h-4 w-4 shrink-0 text-slate-400 transition group-open:rotate-180"
            aria-hidden
          />
        </summary>
        <ul className="divide-y divide-slate-800 border-t border-slate-800 px-4 text-sm">
          {(units ?? []).map((unit) => (
            <li key={unit.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span className={unit.archived ? 'text-slate-500 line-through' : 'text-slate-100'}>
                {unit.name} ({unit.abbreviation}) · {unit.dimension} · {unit.factorToBase}
              </span>
              {canEdit ? (
                <span className="flex gap-2">
                  {!unit.archived ? (
                    <button
                      type="button"
                      className="min-h-11 rounded-lg border border-slate-700 px-3 text-xs font-bold"
                      onClick={() => void archiveUnit(unit.id)}
                    >
                      Archive
                    </button>
                  ) : null}
                  {confirmDeleteId === unit.id ? (
                    <>
                      <button
                        type="button"
                        className="min-h-11 rounded-lg border border-rose-700 bg-rose-950/60 px-3 text-xs font-bold text-rose-100 disabled:opacity-50"
                        disabled={deletingId === unit.id}
                        onClick={() => void deleteUnit(unit.id)}
                      >
                        Confirm delete
                      </button>
                      <button
                        type="button"
                        className="min-h-11 rounded-lg border border-slate-700 px-3 text-xs font-bold text-slate-300"
                        onClick={() => setConfirmDeleteId(null)}
                      >
                        Cancel
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="min-h-11 rounded-lg border border-rose-900/60 px-3 text-xs font-bold text-rose-200"
                      onClick={() => setConfirmDeleteId(unit.id)}
                    >
                      Delete
                    </button>
                  )}
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      </details>
    </DashboardCard>
  );
}