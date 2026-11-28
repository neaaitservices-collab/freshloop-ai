'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

export function MonthlyCostEditor({ cost }: { cost: number }) {
  const router = useRouter();
  const [value, setValue] = useState(String(cost));
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  return (
    <form
      className="mt-3 flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        setPending(true);
        setError(null);
        void fetch('/api/admin/roi-monthly-cost', {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ monthlyCost: value }),
        })
          .then(async (response) => {
            const json = (await response.json()) as { success?: boolean; error?: string };
            if (!response.ok || !json.success) {
              setError(json.error || 'Monthly cost could not be saved.');
              return;
            }
            router.refresh();
          })
          .catch(() => setError('Monthly cost could not be saved.'))
          .finally(() => setPending(false));
      }}
    >
      <label className="text-[11px] font-bold text-slate-400">
        FreshLoop monthly cost
        <input
          inputMode="decimal"
          value={value}
          onChange={(event) => setValue(event.target.value)}
          className="mt-1 min-h-11 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 text-sm text-slate-100"
        />
      </label>
      <button
        type="submit"
        disabled={pending}
        className="min-h-11 rounded-xl bg-emerald-400 px-4 text-sm font-black text-slate-950 disabled:opacity-60"
      >
        {pending ? 'Saving…' : 'Save cost'}
      </button>
      {error ? (
        <p role="alert" className="text-[11px] font-semibold text-rose-300">
          {error}
        </p>
      ) : null}
    </form>
  );
}
