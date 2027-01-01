'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { CountReportActions } from '@/components/features/inventory/CountReportActions';
import { CountReportDepartmentSummary } from '@/components/features/inventory/CountReportDepartmentSummary';
import { CountReportKpiStrip } from '@/components/features/inventory/CountReportKpiStrip';
import { CountReportLines } from '@/components/features/inventory/CountReportLines';
import { locationLabel } from '@/lib/domains/inventory/locationLabel';
import type { CountSessionSummary } from '@/lib/domains/inventory/countSessions/countSessionTypes';
import type { CountReviewLine } from '@/lib/domains/inventory/countSessions/countVariance';
import { groupCountReviewByDepartment } from '@/lib/domains/inventory/countSessions/countReportByDepartment';
import { summarizeCountReview } from '@/lib/domains/inventory/countSessions/countReportSummary';
import { countApprovalBlockReason } from '@/lib/domains/inventory/countSessions/countSessionApprovePolicy';
import { useDepartmentNames } from '@/hooks/use-department-options';
import { useRole } from '@/components/auth/RoleProvider';
import type { CountSessionStatus } from '@prisma/client';

async function readJson<T>(response: Response): Promise<T> {
  const json = (await response.json()) as T & { error?: string; success?: boolean };
  if (!response.ok || json.success === false) {
    throw new Error(json.error || 'Request failed.');
  }
  return json;
}

export function CountSessionReviewPanel({
  sessionId,
  status,
  scopeLocation,
  busy,
  setBusy,
  setError,
  onSessionChange,
}: {
  sessionId: string;
  status: CountSessionStatus;
  scopeLocation: string | null;
  busy: boolean;
  setBusy: (value: boolean) => void;
  setError: (value: string | null) => void;
  onSessionChange: () => Promise<void>;
}) {
  const { activeUser } = useRole();
  const [lines, setLines] = useState<CountReviewLine[]>([]);
  const [sessionMeta, setSessionMeta] = useState<CountSessionSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [storeName, setStoreName] = useState('');
  const [defaultEmail, setDefaultEmail] = useState<string | null>(null);

  const loadReview = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch(`/api/count-sessions/${sessionId}/review`, { cache: 'no-store' });
      const data = await readJson<{ lines: CountReviewLine[]; session: CountSessionSummary }>(response);
      setLines(data.lines);
      setSessionMeta(data.session);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not load count review.');
    } finally {
      setLoading(false);
    }
  }, [sessionId, setError]);

  useEffect(() => {
    void loadReview();
  }, [loadReview]);

  useEffect(() => {
    void (async () => {
      try {
        const response = await fetch('/api/admin/settings', { cache: 'no-store' });
        if (!response.ok) return;
        const json = (await response.json()) as {
          settings?: { storeName?: string; countReportEmail?: string | null };
        };
        setStoreName(json.settings?.storeName?.trim() ?? '');
        setDefaultEmail(json.settings?.countReportEmail ?? null);
      } catch {
        // tolerate settings load failure
      }
    })();
  }, []);

  const reopen = async () => {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/count-sessions/${sessionId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'reopen' }),
      });
      await readJson(response);
      await onSessionChange();
      window.dispatchEvent(new Event('freshloop-inventory-updated'));
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not send count back for recount.');
    } finally {
      setBusy(false);
    }
  };

  const approve = async () => {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/count-sessions/${sessionId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'approve' }),
      });
      await readJson(response);
      await onSessionChange();
      await loadReview();
      window.dispatchEvent(new Event('freshloop-inventory-updated'));
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not approve count.');
    } finally {
      setBusy(false);
    }
  };

  const summary = useMemo(() => summarizeCountReview(lines), [lines]);
  const departmentReport = useMemo(() => groupCountReviewByDepartment(lines), [lines]);

  const departmentNames = useDepartmentNames();
  const departmentLabel = sessionMeta?.scopeDepartment
    ? departmentNames.get(sessionMeta.scopeDepartment) ?? sessionMeta.scopeDepartment
    : null;
  const scopeLabel = useMemo(() => {
    if (!sessionMeta) return null;
    const scope = [
      sessionMeta.scopeLocation ? locationLabel(sessionMeta.scopeLocation) : null,
      sessionMeta.scopeDepartment
        ? departmentNames.get(sessionMeta.scopeDepartment) ?? sessionMeta.scopeDepartment
        : null,
    ]
      .filter(Boolean)
      .join(' · ');
    return scope || 'Store count';
  }, [departmentNames, sessionMeta]);

  const panelStatus = sessionMeta?.status ?? status;

  const approveBlockedReason =
    status === 'SUBMITTED' && activeUser && sessionMeta
      ? countApprovalBlockReason({
          actorId: activeUser.id,
          actorRole: activeUser.role,
          submittedBy: sessionMeta.submittedBy,
          counterIds: lines.map((line) => line.countedBy),
        })
      : null;

  if (loading) {
    return (
      <section className="rounded-2xl border border-slate-800 p-4">
        <p className="text-sm text-slate-400">Loading review…</p>
      </section>
    );
  }

  return (
    <section aria-labelledby="count-report-heading">
      <h2 id="count-report-heading" className="sr-only">
        Physical count report
      </h2>
      <CountReportActions
        sessionId={sessionId}
        status={panelStatus}
        departmentLabel={departmentLabel}
        scopeLabel={scopeLabel}
        submittedAt={sessionMeta?.submittedAt ?? null}
        approvedAt={sessionMeta?.approvedAt ?? null}
        summary={summary}
        lines={lines}
        defaultEmail={defaultEmail}
        storeName={storeName || null}
        canApprove={status === 'SUBMITTED'}
        approveDisabled={busy || loading || Boolean(approveBlockedReason)}
        approveBlockedReason={approveBlockedReason}
        onApprove={() => void approve()}
        canReopen={status === 'SUBMITTED'}
        reopenDisabled={busy || loading}
        onReopen={() => void reopen()}
      >
        <CountReportKpiStrip summary={summary} />
        {departmentReport.groups.length >= 2 ? (
          <CountReportDepartmentSummary report={departmentReport} />
        ) : null}
        <CountReportLines
          lines={lines}
          scopeLocation={scopeLocation}
          departmentReport={departmentReport}
        />
      </CountReportActions>
    </section>
  );
}