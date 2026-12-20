'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRole } from '@/components/auth/RoleProvider';
import { Button } from '@/components/ui/Button';
import { CountDueBadge } from '@/components/features/inventory/CountDueBadge';
import { RequestFiscalCountModal } from '@/components/features/inventory/RequestFiscalCountModal';
import { canStartCountSession } from '@/lib/domains/auth/roleVisibility';
import { locationLabel } from '@/lib/domains/inventory/locationLabel';
import type { CountSessionSummary } from '@/lib/domains/inventory/countSessions/countSessionTypes';
import type { CountRequestSummary } from '@/lib/domains/inventory/countSessions/countRequests';
import {
  buildDepartmentStartPayload,
  COUNT_DEPARTMENT_OPTIONS,
  DEFAULT_COUNT_DEPARTMENT,
  parseCountDepartmentSelectValue,
} from '@/lib/domains/inventory/countSessions/countDepartmentChoices';
import type { Department } from '@prisma/client';
import { isManager } from '@/lib/utils/roles';

export default function InventoryCountsPage() {
  const { activeUser } = useRole();
  const manager = Boolean(activeUser && isManager(activeUser.role));
  const canStartCount = Boolean(activeUser && canStartCountSession(activeUser.role));
  const [sessions, setSessions] = useState<CountSessionSummary[]>([]);
  const [requests, setRequests] = useState<CountRequestSummary[]>([]);
  const [startChoice, setStartChoice] = useState<Department>(DEFAULT_COUNT_DEPARTMENT);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const loadRequests = useCallback(() => {
    if (!manager) return;
    void fetch('/api/count-requests', { cache: 'no-store' })
      .then(async (response) => {
        const json = (await response.json()) as { requests?: CountRequestSummary[] };
        if (response.ok) setRequests(json.requests ?? []);
      })
      .catch(() => undefined);
  }, [manager]);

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

  useEffect(() => {
    loadRequests();
  }, [loadRequests]);

  const startCount = async () => {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch('/api/count-sessions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildDepartmentStartPayload(startChoice)),
      });
      const json = (await response.json()) as { session?: CountSessionSummary; error?: string };
      if (!response.ok || !json.session) throw new Error(json.error || 'Could not start count.');
      window.location.href = `/inventory/counts/${json.session.id}`;
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not start count.');
      setBusy(false);
    }
  };

  const cancelRequest = async (id: string) => {
    setError(null);
    try {
      const response = await fetch(`/api/count-requests/${id}/cancel`, { method: 'POST' });
      const json = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(json.error || 'Could not cancel request.');
      loadRequests();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not cancel request.');
    }
  };

  const deleteSession = async (session: CountSessionSummary) => {
    const lineText = session.lineCount === 1 ? '1 line' : `${session.lineCount} lines`;
    if (!window.confirm(`Delete this draft count and its ${lineText}?`)) return;
    setError(null);
    setDeletingId(session.id);
    try {
      const response = await fetch(`/api/count-sessions/${session.id}`, { method: 'DELETE' });
      const json = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(json.error || 'Could not delete count.');
      setSessions((current) => current.filter((row) => row.id !== session.id));
      loadRequests();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not delete count.');
    } finally {
      setDeletingId(null);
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
      {manager ? (
        <section className="rounded-2xl border border-slate-800 bg-slate-950/80 p-4">
          <Button type="button" className="w-full" onClick={() => setModalOpen(true)}>
            Request fiscal count
          </Button>
          {requests.length > 0 ? (
            <ul className="mt-4 divide-y divide-slate-800 border-t border-slate-800">
              {requests.map((request) => (
                <li key={request.id} className="flex flex-col gap-2 py-3 text-sm">
                  <div className="flex items-start justify-between gap-2">
                    <span className="font-semibold text-white">
                      {request.dueDate} ·{' '}
                      {request.scope === 'STORE'
                        ? 'Whole store'
                        : request.departments.join(', ')}
                    </span>
                    <span className="text-xs text-slate-400">{request.status}</span>
                  </div>
                  {request.note ? <p className="text-xs text-slate-400">{request.note}</p> : null}
                  {request.status === 'OPEN' ? (
                    <Button
                      type="button"
                      variant="secondary"
                      className="w-full"
                      onClick={() => void cancelRequest(request.id)}
                    >
                      Cancel
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-3 text-xs text-slate-500">No open fiscal count requests.</p>
          )}
        </section>
      ) : null}
      {canStartCount ? (
        <section className="rounded-2xl border border-slate-800 bg-slate-950/80 p-4">
          <label className="text-xs font-bold uppercase tracking-wide text-slate-500">Department</label>
          <select
            value={startChoice}
            onChange={(event) =>
              setStartChoice(parseCountDepartmentSelectValue(event.target.value))
            }
            className="mt-2 w-full min-h-11 rounded-xl border border-slate-700 bg-slate-900 px-3 text-sm text-white"
          >
            {COUNT_DEPARTMENT_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
          <Button type="button" className="mt-4 w-full" disabled={busy} onClick={() => void startCount()}>
            Start count session
          </Button>
        </section>
      ) : null}
      <ul className="divide-y divide-slate-800 rounded-2xl border border-slate-800">
        {sessions.map((session) => (
          <li key={session.id} className="flex items-stretch">
            <Link
              href={`/inventory/counts/${session.id}`}
              className="flex min-h-11 min-w-0 flex-1 items-center justify-between px-4 py-3 text-sm hover:bg-slate-900/50"
            >
              <span className="font-semibold text-white">
                {session.scopeLocation ? locationLabel(session.scopeLocation) : 'Department'}{' '}
                · {session.lineCount} lines
              </span>
              <span className="text-xs text-slate-400">{session.status}</span>
            </Link>
            {manager && session.status === 'DRAFT' ? (
              <button
                type="button"
                aria-label="Delete draft count"
                disabled={deletingId === session.id}
                onClick={() => void deleteSession(session)}
                className="min-h-11 shrink-0 px-4 text-xs font-bold text-rose-300 hover:bg-rose-950/30 disabled:opacity-50"
              >
                {deletingId === session.id ? 'Deleting…' : 'Delete'}
              </button>
            ) : null}
          </li>
        ))}
      </ul>
      {manager ? (
        <RequestFiscalCountModal
          open={modalOpen}
          onClose={() => setModalOpen(false)}
          onSaved={loadRequests}
        />
      ) : null}
    </div>
  );
}