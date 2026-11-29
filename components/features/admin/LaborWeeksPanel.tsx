'use client';

import { useCallback, useEffect, useState } from 'react';
import { formatBucketLabel } from '@/lib/domains/stats/storeTime';
import { DashboardCard } from '@/components/features/admin/DashboardCard';

type WeekRow = {
  weekStart: string;
  hoursSaved: number | null;
  hourlyRateCents: number | null;
};

const INPUT =
  'w-24 min-h-11 rounded-lg border border-slate-700 bg-slate-950 px-2 text-right font-mono text-sm text-slate-100';

export function LaborWeeksPanel() {
  const [rows, setRows] = useState<WeekRow[] | null>(null);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await fetch('/api/admin/labor-weeks', { cache: 'no-store' });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setError(json.error || 'Labor weeks could not be loaded.');
        return;
      }
      const weeks = json.weeks as WeekRow[];
      setRows(weeks);
      const next: Record<string, string> = {};
      for (const row of weeks) {
        next[row.weekStart] =
          row.hoursSaved == null ? '' : Number.isFinite(row.hoursSaved) ? String(row.hoursSaved) : '';
      }
      setDraft(next);
    } catch {
      setError('Labor weeks could not be loaded.');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const saveWeek = async (weekStart: string) => {
    const value = draft[weekStart] ?? '';
    setSaving(weekStart);
    setMessage(null);
    setError(null);
    try {
      const res = await fetch('/api/admin/labor-weeks', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ weekStart, hoursSaved: value }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setError(json.error || 'Could not save hours for that week.');
        return;
      }
      setMessage(`Saved week of ${formatBucketLabel(weekStart)}.`);
      await load();
    } catch {
      setError('Could not save hours for that week.');
    } finally {
      setSaving(null);
    }
  };

  return (
    <DashboardCard className="p-4" aria-label="Labor hours saved">
      <h2 className="text-base font-black text-slate-50">Labor hours saved</h2>
      <p className="mt-1 text-xs leading-snug text-slate-400">
        One row per Monday (Toronto). Hours feed owner ROI as dollars saved at the rate in effect when you save.
      </p>
      {error ? (
        <p className="mt-3 rounded-lg border border-rose-900/40 bg-rose-950/30 px-3 py-2 text-sm text-rose-200">
          {error}
        </p>
      ) : null}
      {message ? (
        <p className="mt-3 rounded-lg border border-emerald-900/40 bg-emerald-950/20 px-3 py-2 text-sm text-emerald-200">
          {message}
        </p>
      ) : null}
      {!rows ? (
        <div className="mt-4 h-24 animate-pulse rounded-lg bg-slate-800" />
      ) : (
        <ul className="mt-4 space-y-3">
          {rows.map((row) => (
            <li key={row.weekStart} className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-sm font-bold text-slate-100">Week of {formatBucketLabel(row.weekStart)}</p>
                <p className="text-[11px] text-slate-500">Monday {row.weekStart}</p>
              </div>
              <div className="flex items-center gap-2">
                <label className="sr-only" htmlFor={`labor-${row.weekStart}`}>
                  Hours saved week of {row.weekStart}
                </label>
                <input
                  id={`labor-${row.weekStart}`}
                  type="text"
                  inputMode="decimal"
                  value={draft[row.weekStart] ?? ''}
                  onChange={(event) => {
                    setDraft((current) => ({ ...current, [row.weekStart]: event.target.value }));
                    setMessage(null);
                  }}
                  className={INPUT}
                  placeholder="—"
                />
                <span className="text-xs font-semibold text-slate-400">hrs</span>
                <button
                  type="button"
                  disabled={saving === row.weekStart}
                  onClick={() => void saveWeek(row.weekStart)}
                  className="inline-flex min-h-11 items-center rounded-lg bg-emerald-400 px-3 text-xs font-black text-slate-950 disabled:opacity-60"
                >
                  {saving === row.weekStart ? 'Saving…' : 'Save'}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </DashboardCard>
  );
}