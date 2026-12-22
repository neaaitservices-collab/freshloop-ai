'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRole } from '@/components/auth/RoleProvider';
import { Button } from '@/components/ui/Button';
import { CountDueBadge } from '@/components/features/inventory/CountDueBadge';
import { RequestDatedCountForm } from '@/components/features/inventory/RequestDatedCountForm';
import { canStartCountSession } from '@/lib/domains/auth/roleVisibility';
import type { CountSessionSummary } from '@/lib/domains/inventory/countSessions/countSessionTypes';
import type { CountRequestSummary } from '@/lib/domains/inventory/countSessions/countRequests';
import {
  buildDepartmentStartPayload,
  countPickerDepartments,
  defaultCountDepartment,
  parseCountDepartmentSelectValue,
} from '@/lib/domains/inventory/countSessions/countDepartmentChoices';
import { useDepartmentNames, useDepartmentOptions } from '@/hooks/use-department-options';
import {
  countHistoryDateLabel,
  countHistoryScopeLabel,
  countRequestDueDateLabel,
  countRequestScopeLabel,
} from '@/lib/domains/inventory/countSessions/countHistoryLabel';
import { subscribeInventoryUpdated } from '@/lib/domains/inventory/inventoryEvents';
import { torontoToday } from '@/lib/domains/stats/storeTime';
import { canManageInventory } from '@/lib/utils/roles';

type StaffPickerUser = {
  id: string;
  name: string;
  role: string;
  deactivatedAt: string | null;
};

function AssignEmployeesChecklist({
  staff,
  selectedIds,
  onChange,
}: {
  staff: StaffPickerUser[];
  selectedIds: string[];
  onChange: (ids: string[]) => void;
}) {
  const selected = useMemo(() => new Set(selectedIds), [selectedIds]);
  return (
    <fieldset className="mt-3">
      <legend className="text-xs font-bold text-slate-300">
        Assign employees (optional — leave unchecked for manager-only)
      </legend>
      <ul className="mt-2 max-h-40 space-y-1 overflow-y-auto">
        {staff.map((member) => (
          <li key={member.id}>
            <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm text-white">
              <input
                type="checkbox"
                checked={selected.has(member.id)}
                onChange={(event) => {
                  const next = new Set(selectedIds);
                  if (event.target.checked) next.add(member.id);
                  else next.delete(member.id);
                  onChange([...next]);
                }}
              />
              <span className="truncate">
                {member.name}{' '}
                <span className="text-xs text-slate-500">({member.role.replace(/_/g, ' ')})</span>
              </span>
            </label>
          </li>
        ))}
      </ul>
    </fieldset>
  );
}

export type CountRequestRowAction = 'start' | 'resume';

/** Pure row CTA: Resume only when a linked draft exists; Start for OPEN/STARTED without one. */
export function countRequestRowPrimaryAction(request: {
  status: CountRequestSummary['status'];
  linkedDraftSessionId: string | null;
}): CountRequestRowAction | null {
  if (request.linkedDraftSessionId) return 'resume';
  if (request.status === 'OPEN' || request.status === 'STARTED') return 'start';
  return null;
}

export function countRequestShowCancel(request: {
  status: CountRequestSummary['status'];
  linkedDraftSessionId: string | null;
}): boolean {
  return request.status === 'OPEN' && !request.linkedDraftSessionId;
}

function assigneeSummary(
  ids: string[],
  staffById: Map<string, StaffPickerUser>
): string {
  if (ids.length === 0) return 'Manager only';
  const names = ids
    .map((id) => staffById.get(id)?.name)
    .filter((name): name is string => Boolean(name));
  if (names.length === 0) return `${ids.length} assigned`;
  if (names.length <= 2) return names.join(', ');
  return `${names[0]} +${names.length - 1}`;
}

export default function InventoryCountsPage() {
  const router = useRouter();
  const { activeUser } = useRole();
  const manager = Boolean(activeUser && canManageInventory(activeUser.role));
  const floorStaff = activeUser?.role === 'FLOOR_STAFF';
  const canStartCount = Boolean(activeUser && canStartCountSession(activeUser.role));
  const todayYmd = useMemo(() => torontoToday(), []);
  const [sessions, setSessions] = useState<CountSessionSummary[]>([]);
  const [sessionsLoaded, setSessionsLoaded] = useState(false);
  const [requests, setRequests] = useState<CountRequestSummary[]>([]);
  const [assignableStaff, setAssignableStaff] = useState<StaffPickerUser[]>([]);
  const departmentOptions = useDepartmentOptions();
  const departmentNames = useDepartmentNames();
  const countDepartments = useMemo(() => countPickerDepartments(departmentOptions), [departmentOptions]);
  const [startChoice, setStartChoice] = useState<string>(
    () => defaultCountDepartment(countPickerDepartments([])) ?? 'PRODUCE'
  );
  useEffect(() => {
    const first = defaultCountDepartment(countDepartments);
    if (first) setStartChoice((current) => countDepartments.some((row) => row.code === current) ? current : first);
  }, [countDepartments]);
  const [startAssignees, setStartAssignees] = useState<string[]>([]);
  const [editingTeamId, setEditingTeamId] = useState<string | null>(null);
  const [editAssignees, setEditAssignees] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [requestFormOpen, setRequestFormOpen] = useState(false);
  const [storeStartDept, setStoreStartDept] = useState<Record<string, string>>({});
  const [startingRequestId, setStartingRequestId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [savingTeamId, setSavingTeamId] = useState<string | null>(null);

  const staffById = useMemo(
    () => new Map(assignableStaff.map((row) => [row.id, row])),
    [assignableStaff]
  );

  const loadSessions = useCallback(() => {
    return fetch('/api/count-sessions', { cache: 'no-store' })
      .then(async (response) => {
        const json = (await response.json()) as {
          sessions?: CountSessionSummary[];
          error?: string;
        };
        if (!response.ok) throw new Error(json.error || 'Could not load sessions.');
        setSessions(json.sessions ?? []);
      })
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : 'Could not load sessions.');
      })
      .finally(() => {
        setSessionsLoaded(true);
      });
  }, []);

  const loadRequests = useCallback(() => {
    if (!manager) return Promise.resolve();
    return fetch('/api/count-requests', { cache: 'no-store' })
      .then(async (response) => {
        const json = (await response.json()) as { requests?: CountRequestSummary[] };
        if (response.ok) setRequests(json.requests ?? []);
      })
      .catch(() => undefined);
  }, [manager]);

  const loadStaff = useCallback(() => {
    if (!manager) return Promise.resolve();
    return fetch('/api/users', { cache: 'no-store' })
      .then(async (response) => {
        const json = (await response.json()) as { users?: StaffPickerUser[] };
        if (!response.ok) return;
        const rows = (json.users ?? [])
          .filter(
            (row) =>
              row.deactivatedAt == null &&
              (row.role === 'RECEIVING_CLERK' || row.role === 'FLOOR_STAFF')
          )
          .sort((a, b) => a.name.localeCompare(b.name));
        setAssignableStaff(rows);
      })
      .catch(() => undefined);
  }, [manager]);

  useEffect(() => {
    void loadSessions();
  }, [loadSessions]);

  useEffect(() => {
    if (!manager) return;
    void Promise.all([loadRequests(), loadStaff()]);
  }, [manager, loadRequests, loadStaff]);

  useEffect(() => {
    return subscribeInventoryUpdated(() => {
      void loadSessions();
      void loadRequests();
    });
  }, [loadSessions, loadRequests]);

  const startCount = async () => {
    setBusy(true);
    setError(null);
    try {
      const payload = {
        ...buildDepartmentStartPayload(startChoice),
        ...(startAssignees.length > 0 ? { assignedStaffIds: startAssignees } : {}),
      };
      const response = await fetch('/api/count-sessions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = (await response.json()) as { session?: CountSessionSummary; error?: string };
      if (!response.ok || !json.session) throw new Error(json.error || 'Could not start count.');
      router.push(`/inventory/counts/${json.session.id}`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not start count.');
      setBusy(false);
    }
  };

  const startFromRequest = async (request: CountRequestSummary) => {
    setStartingRequestId(request.id);
    setError(null);
    try {
      const body =
        request.scope === 'STORE'
          ? {
              scopeDepartment:
                storeStartDept[request.id] ??
                defaultCountDepartment(countDepartments) ??
                countDepartments[0]?.code,
            }
          : {};
      const response = await fetch(`/api/count-requests/${request.id}/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const json = (await response.json()) as { session?: CountSessionSummary; error?: string };
      if (!response.ok || !json.session) {
        throw new Error(json.error || 'Could not start count.');
      }
      router.push(`/inventory/counts/${json.session.id}`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not start count.');
      setStartingRequestId(null);
    }
  };

  const resumeFromRequest = (request: CountRequestSummary) => {
    const sessionId = request.linkedDraftSessionId;
    if (!sessionId) return;
    router.push(`/inventory/counts/${sessionId}`);
  };

  const saveTeam = async (sessionId: string) => {
    setSavingTeamId(sessionId);
    setError(null);
    try {
      const response = await fetch(`/api/count-sessions/${sessionId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'assign', assignedStaffIds: editAssignees }),
      });
      const json = (await response.json()) as { session?: CountSessionSummary; error?: string };
      if (!response.ok || !json.session) throw new Error(json.error || 'Could not update team.');
      setSessions((current) =>
        current.map((row) => (row.id === sessionId ? { ...row, ...json.session } : row))
      );
      setEditingTeamId(null);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not update team.');
    } finally {
      setSavingTeamId(null);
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

  const inventoryBackHref = floorStaff ? '/inventory/floor' : '/inventory';

  if (!sessionsLoaded) {
    return (
      <div
        className="mx-auto flex w-full max-w-lg flex-col gap-4 px-4 py-6"
        role="status"
        aria-busy="true"
      >
        <div className="h-5 w-28 animate-pulse rounded-xl bg-slate-800/80" />
        <div className="h-8 w-40 animate-pulse rounded-xl bg-slate-800/80" />
        <div className="h-24 w-full animate-pulse rounded-xl bg-slate-800/80" />
        <div className="h-48 w-full animate-pulse rounded-xl bg-slate-800/80" />
      </div>
    );
  }

  return (
    <div className="mx-auto flex w-full max-w-lg flex-col gap-4 px-4 py-6">
      <Link href={inventoryBackHref} className="text-sm font-semibold text-emerald-300">
        ← Inventory
      </Link>
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-xl font-black text-white">Physical counts</h1>
        <CountDueBadge reserveSlot={manager} />
      </div>
      {error ? <p className="text-sm text-rose-300">{error}</p> : null}
      {manager ? (
        <section className="rounded-2xl border border-slate-800 bg-slate-950/80 p-4">
          {requestFormOpen ? (
            <RequestDatedCountForm
              staff={assignableStaff}
              onCancel={() => setRequestFormOpen(false)}
              onSaved={() => void loadRequests()}
            />
          ) : (
            <Button type="button" className="w-full" onClick={() => setRequestFormOpen(true)}>
              Request fiscal count
            </Button>
          )}
          {requests.length > 0 ? (
            <ul className="mt-4 divide-y divide-slate-800 border-t border-slate-800">
              {requests.map((request) => {
                const canStartOnDate = request.dueDate <= todayYmd;
                const hasDraft = Boolean(request.linkedDraftSessionId);
                const primaryAction = countRequestRowPrimaryAction(request);
                const showCancel = countRequestShowCancel(request);
                const inProgress = request.status === 'STARTED' || hasDraft;
                const assignedLabel = assigneeSummary(request.assignedStaffIds, staffById);
                const rowTitle = `${countRequestDueDateLabel(request.dueDate)} · ${countRequestScopeLabel(request, departmentNames)}`;
                const statusLabel = inProgress
                  ? `IN PROGRESS · ${assignedLabel}`
                  : request.status === 'OPEN'
                    ? `OPEN · Assigned: ${assignedLabel}`
                    : request.status;
                return (
                  <li key={request.id} className="flex flex-col gap-2 py-3 text-sm">
                    <div className="flex items-start justify-between gap-2">
                      <span className="font-semibold text-white">{rowTitle}</span>
                      <span className="text-right text-xs text-slate-400">{statusLabel}</span>
                    </div>
                    {request.note ? <p className="text-xs text-slate-400">{request.note}</p> : null}
                    {request.scope === 'STORE' && canStartOnDate && !hasDraft ? (
                      <label className="text-xs font-bold text-slate-500">
                        Department to count
                        <select
                          value={
                            storeStartDept[request.id] ??
                            defaultCountDepartment(countDepartments) ??
                            countDepartments[0]?.code ??
                            ''
                          }
                          onChange={(event) =>
                            setStoreStartDept((current) => ({
                              ...current,
                              [request.id]: parseCountDepartmentSelectValue(event.target.value),
                            }))
                          }
                          className="mt-1 w-full min-h-11 rounded-xl border border-slate-700 bg-slate-900 px-3 text-sm text-white"
                        >
                          {countDepartments.map((opt) => (
                            <option key={opt.code} value={opt.code}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </label>
                    ) : null}
                    <div className="flex gap-2">
                      {primaryAction === 'resume' ? (
                        <Button
                          type="button"
                          className="flex-1"
                          onClick={() => resumeFromRequest(request)}
                        >
                          Resume count
                        </Button>
                      ) : null}
                      {primaryAction === 'start' ? (
                        <Button
                          type="button"
                          className="flex-1"
                          disabled={!canStartOnDate || startingRequestId === request.id}
                          onClick={() => void startFromRequest(request)}
                        >
                          {!canStartOnDate
                            ? `Starts ${countRequestDueDateLabel(request.dueDate)}`
                            : startingRequestId === request.id
                              ? 'Starting…'
                              : 'Start count'}
                        </Button>
                      ) : null}
                      {showCancel ? (
                        <Button
                          type="button"
                          variant="secondary"
                          className="flex-1"
                          onClick={() => void cancelRequest(request.id)}
                        >
                          Cancel
                        </Button>
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : requestFormOpen ? null : (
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
            {countDepartments.map((opt) => (
              <option key={opt.code} value={opt.code}>
                {opt.label}
              </option>
            ))}
          </select>
          <AssignEmployeesChecklist
            staff={assignableStaff}
            selectedIds={startAssignees}
            onChange={setStartAssignees}
          />
          <Button type="button" className="mt-4 w-full" disabled={busy} onClick={() => void startCount()}>
            Start count session
          </Button>
        </section>
      ) : null}
      {!manager && sessions.length === 0 ? (
        <p className="text-sm text-slate-400">No counts assigned to you.</p>
      ) : null}
      <ul className="divide-y divide-slate-800 rounded-2xl border border-slate-800">
        {sessions.map((session) => {
          const teamCount = session.assignedStaffIds?.length ?? 0;
          const teamLabel =
            teamCount === 0 ? 'Team: Manager only' : `Team: ${teamCount} assigned`;
          const historyDate = countHistoryDateLabel(session);
          return (
            <li key={session.id} className="flex flex-col">
              <div className="flex items-stretch">
                <Link
                  href={`/inventory/counts/${session.id}`}
                  className="flex min-h-11 min-w-0 flex-1 flex-col justify-center px-4 py-3 text-sm hover:bg-slate-900/50"
                >
                  <span className="font-semibold text-white">
                    {countHistoryScopeLabel(session, departmentNames)} · {session.lineCount} lines
                  </span>
                  {manager && session.status === 'DRAFT' ? (
                    <span className="mt-0.5 text-xs text-slate-500">{teamLabel}</span>
                  ) : null}
                  <span className="mt-0.5 text-xs text-slate-400">
                    {session.status}
                    {historyDate ? ` · ${historyDate}` : ''}
                  </span>
                </Link>
                {manager && session.status === 'DRAFT' ? (
                  <div className="flex shrink-0 flex-col justify-center gap-1 pr-2">
                    <button
                      type="button"
                      className="min-h-11 px-2 text-xs font-bold text-emerald-300 hover:bg-slate-900/50"
                      onClick={() => {
                        setEditingTeamId((current) =>
                          current === session.id ? null : session.id
                        );
                        setEditAssignees(session.assignedStaffIds ?? []);
                      }}
                    >
                      Edit team
                    </button>
                    <button
                      type="button"
                      aria-label="Delete draft count"
                      disabled={deletingId === session.id}
                      onClick={() => void deleteSession(session)}
                      className="min-h-11 px-2 text-xs font-bold text-rose-300 hover:bg-rose-950/30 disabled:opacity-50"
                    >
                      {deletingId === session.id ? 'Deleting…' : 'Delete'}
                    </button>
                  </div>
                ) : null}
              </div>
              {manager && session.status === 'DRAFT' && editingTeamId === session.id ? (
                <div className="border-t border-slate-800 px-4 py-3">
                  <AssignEmployeesChecklist
                    staff={assignableStaff}
                    selectedIds={editAssignees}
                    onChange={setEditAssignees}
                  />
                  <div className="mt-3 flex gap-2">
                    <Button
                      type="button"
                      className="flex-1"
                      disabled={savingTeamId === session.id}
                      onClick={() => void saveTeam(session.id)}
                    >
                      {savingTeamId === session.id ? 'Saving…' : 'Save'}
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      className="flex-1"
                      onClick={() => setEditingTeamId(null)}
                    >
                      Cancel
                    </Button>
                  </div>
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}