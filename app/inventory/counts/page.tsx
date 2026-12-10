'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui/Button';
import { locationLabel } from '@/lib/domains/inventory/locationLabel';
import type { CountSessionSummary } from '@/lib/domains/inventory/countSessions/countSessionTypes';
import { COUNT_LOCATIONS } from '@/lib/domains/inventory/countSessions/countSessionTypes';
import { CountDueBadge } from '@/components/features/inventory/CountDueBadge';

export default function InventoryCountsPage() {
  const [sessions, setSessions] = useState<CountSessionSummary[]>([]);
  const [location, setLocation] = useState<string>(COUNT_LOCATIONS[0]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void fetch('/api/count-sessions', { cache: 'no-store' })
      .then(async (response) => {
        const json = (await response.json()) as { sessions?: CountSessionSummary[]; error?: string };
        if (!response.ok) throw new Error(json.error || 'Could not load sessions.');
        setSessions(json.sessions ?? []);
      })
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : 'Could not load sessions.');
      });
  }, []);

  const startCount = async () => {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch('/api/count-sessions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scopeLocation: location }),
      });
      const json = (await response.json()) as { session?: CountSessionSummary; error?: string };
      if (!response.ok || !json.session) throw new Error(json.error || 'Could not start count.');
      window.location.href = `/inventory/counts/${json.session.id}`;
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not start count.');
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto flex w-full max-w-lg flex-col gap-4 px-4 py-6">
      <Link href="/inventory" className="text-sm font-semibold text-emerald-300">
        ← Inventory
      </Link>
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-xl font-black text-white">Physical counts</h1>
        <CountDueBadge />
      </div>
      {error ? <p className="text-sm text-rose-300">{error}</p> : null}
      <section className="rounded-2xl border border-slate-800 bg-slate-950/80 p-4">
        <label className="text-xs font-bold uppercase tracking-wide text-slate-500">Location</label>
        <select
          value={location}
          onChange={(event) => setLocation(event.target.value)}
          className="mt-2 w-full min-h-11 rounded-xl border border-slate-700 bg-slate-900 px-3 text-sm text-white"
        >
          {COUNT_LOCATIONS.map((value) => (
            <option key={value} value={value}>
              {locationLabel(value)}
            </option>
          ))}
        </select>
        <Button type="button" className="mt-4 w-full" disabled={busy} onClick={() => void startCount()}>
          Start count session
        </Button>
      </section>
      <ul className="divide-y divide-slate-800 rounded-2xl border border-slate-800">
        {sessions.map((session) => (
          <li key={session.id}>
            <Link
              href={`/inventory/counts/${session.id}`}
              className="flex min-h-11 items-center justify-between px-4 py-3 text-sm hover:bg-slate-900/50"
            >
              <span className="font-semibold text-white">
                {session.scopeLocation ? locationLabel(session.scopeLocation) : 'Department'}{' '}
                · {session.lineCount} lines
              </span>
              <span className="text-xs text-slate-400">{session.status}</span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}