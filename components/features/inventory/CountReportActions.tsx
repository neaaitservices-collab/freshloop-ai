'use client';

import Link from 'next/link';
import React, { useEffect, useMemo, useState } from 'react';
import { Button } from '@/components/ui/Button';
import type { CountReviewLine } from '@/lib/domains/inventory/countSessions/countVariance';
import { buildCountReportCompose, COUNT_REPORT_TRUNCATED_NOTE } from '@/lib/domains/inventory/countSessions/countReportMail';
import type { CountReportSummary } from '@/lib/domains/inventory/countSessions/countReportSummary';
import {
  countReportDateLabel,
  countReportDateTimeLabel,
  countReportHeaderLines,
  countReportLineEntry,
  countReportSubject,
  countReportSummaryLine,
} from '@/lib/domains/inventory/countSessions/countReportText';
import type { CountSessionStatus } from '@prisma/client';

const PRINT_STYLE = `@media print {
  @page { size: letter; margin: 0.5in; }
  body * { visibility: hidden !important; }
  #count-report-print, #count-report-print * { visibility: visible !important; }
  #count-report-print {
    position: absolute;
    left: 0;
    top: 0;
    width: 100%;
    background: #fff;
    color: #000;
  }
  #count-report-print tr { break-inside: avoid; page-break-inside: avoid; }
}`;

export function CountReportActions({
  sessionId,
  status,
  departmentLabel,
  scopeLabel,
  submittedAt,
  approvedAt,
  summary,
  lines,
  defaultEmail,
  storeName,
  canApprove,
  approveDisabled,
  approveBlockedReason,
  onApprove,
  canReopen,
  reopenDisabled,
  onReopen,
  children,
}: {
  sessionId: string;
  status: CountSessionStatus;
  departmentLabel: string | null;
  scopeLabel: string | null;
  submittedAt: string | null;
  approvedAt: string | null;
  summary: CountReportSummary;
  lines: CountReviewLine[];
  defaultEmail: string | null;
  storeName: string | null;
  canApprove: boolean;
  approveDisabled: boolean;
  approveBlockedReason?: string | null;
  onApprove: () => void;
  canReopen?: boolean;
  reopenDisabled?: boolean;
  onReopen?: () => void;
  children: React.ReactNode;
}) {
  const [emailOpen, setEmailOpen] = useState(false);
  const [emailTo, setEmailTo] = useState(defaultEmail ?? '');
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [sendSuccess, setSendSuccess] = useState<string | null>(null);

  useEffect(() => {
    setEmailTo(defaultEmail ?? '');
  }, [defaultEmail]);

  const isoDate = countReportDateLabel(submittedAt ?? approvedAt);
  const subject = countReportSubject({ departmentLabel, scopeLabel, isoDate });
  const headerLines = useMemo(
    () => [
      ...countReportHeaderLines({
        storeName,
        departmentLabel,
        scopeLabel,
        status,
        submittedAt,
        approvedAt,
      }),
      countReportSummaryLine(summary),
      '',
    ],
    [storeName, departmentLabel, scopeLabel, status, submittedAt, approvedAt, summary]
  );
  const lineEntries = useMemo(() => lines.map((line) => countReportLineEntry(line)), [lines]);
  const mailtoTo = emailTo.split(/[,;]/)[0]?.trim() ?? '';

  const compose = useMemo(
    () =>
      buildCountReportCompose({
        to: mailtoTo,
        subject,
        headerLines,
        lineEntries,
      }),
    [mailtoTo, subject, headerLines, lineEntries]
  );

  const bodyPreview = useMemo(() => {
    if (!compose.ok) return '';
    const included = lineEntries.slice(0, compose.includedLines);
    const dropped = lineEntries.length - compose.includedLines;
    const note = dropped > 0 ? COUNT_REPORT_TRUNCATED_NOTE(dropped) : null;
    return [headerLines.join('\n'), ...included, note].filter(Boolean).join('\n');
  }, [compose, headerLines, lineEntries]);

  const submittedLabel = countReportDateLabel(submittedAt);
  const approvedLabel = countReportDateLabel(approvedAt);
  const printedAt = countReportDateTimeLabel(new Date().toISOString());
  const canExport = status === 'SUBMITTED' || status === 'APPROVED';

  const sendReport = async () => {
    setSending(true);
    setSendError(null);
    setSendSuccess(null);
    try {
      const response = await fetch(`/api/count-sessions/${sessionId}/report/email`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ to: emailTo }),
      });
      const json = (await response.json()) as {
        success?: boolean;
        error?: string;
        recipients?: string[];
      };
      if (!response.ok || json.success === false) {
        setSendError(json.error || 'Could not send the count report.');
        return;
      }
      const recipients = json.recipients?.join(', ') || emailTo;
      setSendSuccess(`Sent PDF to ${recipients}`);
    } catch {
      setSendError('Could not send the count report.');
    } finally {
      setSending(false);
    }
  };

  return (
    <>
      <style>{PRINT_STYLE}</style>
      <div
        id="count-report-print"
        className="space-y-4 rounded-2xl border border-slate-800 bg-slate-950/40 p-4 print:border-0 print:bg-white print:p-0"
      >
        <div className="hidden print:block print:space-y-1 print:border-b print:border-slate-300 print:pb-3">
          {storeName ? <p className="text-lg font-bold text-black">{storeName}</p> : null}
          <p className="text-base font-bold text-black">Physical Count Report</p>
          {departmentLabel || scopeLabel ? (
            <p className="text-sm text-black">{departmentLabel ?? scopeLabel}</p>
          ) : null}
          <p className="text-sm text-black">Status: {status}</p>
          {submittedLabel ? <p className="text-sm text-black">Submitted {submittedLabel}</p> : null}
          {approvedLabel ? <p className="text-sm text-black">Approved {approvedLabel}</p> : null}
          <p className="text-sm text-black">Printed {printedAt}</p>
        </div>

        <div className="no-print space-y-2">
          <h2 className="text-sm font-bold text-slate-200">Physical count report</h2>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
            {submittedLabel ? <span>Submitted {submittedLabel}</span> : null}
            {approvedLabel ? <span>Approved {approvedLabel}</span> : null}
          </div>
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
            <Button
              type="button"
              variant="secondary"
              className="min-h-11 w-full sm:w-auto"
              onClick={() => window.print()}
            >
              Print / Save PDF
            </Button>
            {canExport ? (
              <a
                href={`/api/count-sessions/${sessionId}/report/pdf`}
                className="inline-flex min-h-11 w-full items-center justify-center rounded-xl border border-slate-800 bg-slate-900/60 px-4 text-sm font-bold text-slate-300 hover:bg-slate-800/80 sm:w-auto"
              >
                Download PDF
              </a>
            ) : null}
            <Button
              type="button"
              variant="secondary"
              className="min-h-11 w-full sm:w-auto"
              onClick={() => setEmailOpen((open) => !open)}
            >
              Email report
            </Button>
            {canReopen && onReopen ? (
              <Button
                type="button"
                variant="secondary"
                className="min-h-11 w-full sm:w-auto"
                disabled={reopenDisabled}
                onClick={onReopen}
              >
                Send back for recount
              </Button>
            ) : null}
            {canApprove ? (
              <Button
                type="button"
                className="min-h-11 w-full sm:w-auto sm:ml-auto"
                disabled={approveDisabled}
                onClick={onApprove}
              >
                Approve count
              </Button>
            ) : null}
          </div>
          {canApprove && approveBlockedReason ? (
            <p className="text-xs font-medium text-amber-200">
              {approveBlockedReason} Another manager or Admin must approve it.
            </p>
          ) : null}
        </div>

        {emailOpen ? (
          <div className="no-print space-y-3 rounded-xl border border-slate-800 bg-slate-900/60 p-3">
            <label className="block text-xs font-bold text-slate-400">
              To
              <input
                type="text"
                inputMode="email"
                autoComplete="email"
                maxLength={1000}
                value={emailTo}
                onChange={(event) => setEmailTo(event.target.value)}
                placeholder="one to five emails, comma-separated"
                className="mt-1 min-h-11 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 text-sm text-white"
              />
            </label>
            {!defaultEmail ? (
              <p className="text-xs text-slate-500">
                <Link href="/admin/settings" className="text-emerald-400 underline">
                  Set a default in Admin → Settings → Store
                </Link>
              </p>
            ) : null}
            <p className="text-xs text-slate-400">
              Subject: <span className="font-mono text-slate-200">{subject}</span>
            </p>
            <label className="block text-xs font-bold text-slate-400">
              Body preview
              <textarea
                readOnly
                value={compose.ok ? bodyPreview : ''}
                rows={8}
                className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-200"
              />
            </label>
            {!compose.ok ? <p className="text-sm text-rose-200">{compose.error}</p> : null}
            {compose.ok && compose.truncated ? (
              <p className="text-xs text-amber-200">
                {lines.length - compose.includedLines} lines were left out to fit the mail link. Print the PDF for the
                full list.
              </p>
            ) : null}
            {sendError ? <p className="text-sm text-rose-200">{sendError}</p> : null}
            {sendSuccess ? <p className="text-sm text-emerald-200">{sendSuccess}</p> : null}
            <div className="flex flex-wrap gap-2">
              {canExport ? (
                <Button
                  type="button"
                  className="min-h-11"
                  disabled={sending}
                  onClick={() => void sendReport()}
                >
                  {sending ? 'Sending…' : 'Send report (PDF)'}
                </Button>
              ) : null}
              <a
                href={compose.ok ? compose.mailtoUrl : undefined}
                className={`inline-flex min-h-11 items-center justify-center rounded-xl border px-4 text-sm font-bold ${
                  compose.ok
                    ? 'border-emerald-500/40 bg-emerald-950/30 text-emerald-100'
                    : 'pointer-events-none border-slate-700 text-slate-500'
                }`}
              >
                Fallback: Open mail app (text summary only, no PDF attachment)
              </a>
            </div>
          </div>
        ) : null}

        {children}
      </div>
    </>
  );
}
