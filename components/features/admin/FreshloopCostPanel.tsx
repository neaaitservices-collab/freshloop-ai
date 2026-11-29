'use client';

import { useEffect, useState } from 'react';
import { DEFAULT_FRESHLOOP_MONTHLY_COST_USD } from '@/lib/domains/executive/freshLoopMoney';
import { DashboardCard } from '@/components/features/admin/DashboardCard';

const INPUT =
  'mt-1 w-full min-h-12 max-w-xs rounded-xl border border-slate-700 bg-slate-950 px-3 font-mono text-sm text-slate-100';

export function FreshloopCostPanel() {
  const [value, setValue] = useState(String(DEFAULT_FRESHLOOP_MONTHLY_COST_USD));
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        const res = await fetch('/api/admin/settings/freshloop-cost', { cache: 'no-store' });
        const json = await res.json();
        if (res.ok && json.success) {
          setValue(String(json.monthlyCostUsd));
        }
      } catch {
        /* keep default */
      }
    })();
  }, []);

  const save = async () => {
    setSaving(true);
    setMessage(null);
    setError(null);
    try {
      const res = await fetch('/api/admin/settings/freshloop-cost', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ monthlyCostUsd: value }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setError(json.error || 'Could not save FreshLoop monthly cost.');
        return;
      }
      setValue(String(json.monthlyCostUsd));
      setMessage('FreshLoop monthly cost saved.');
    } catch {
      setError('Could not save FreshLoop monthly cost.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <DashboardCard id="freshloop-cost" className="p-4 scroll-mt-24" aria-label="FreshLoop monthly cost">
      <h2 className="text-base font-black text-slate-50">FreshLoop monthly cost</h2>
      <p className="mt-1 text-xs leading-snug text-slate-400">
        Used in owner ROI payback (monthly cost ÷ monthly savings). Managers do not see this field.
      </p>
      <label className="mt-4 block text-xs font-bold text-slate-400">
        Monthly cost (CAD)
        <input
          type="text"
          inputMode="decimal"
          value={value}
          onChange={(event) => setValue(event.target.value)}
          className={INPUT}
        />
      </label>
      {error ? <p className="mt-2 text-sm text-rose-300">{error}</p> : null}
      {message ? <p className="mt-2 text-sm text-emerald-300">{message}</p> : null}
      <button
        type="button"
        disabled={saving}
        onClick={() => void save()}
        className="mt-4 inline-flex min-h-11 items-center rounded-xl bg-emerald-400 px-4 text-sm font-black text-slate-950 disabled:opacity-60"
      >
        {saving ? 'Saving…' : 'Save cost'}
      </button>
    </DashboardCard>
  );
}