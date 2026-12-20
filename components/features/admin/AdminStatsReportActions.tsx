'use client';

import Link from 'next/link';
import React, { useEffect, useMemo, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { buildCountReportCompose, COUNT_REPORT_TRUNCATED_NOTE } from '@/lib/domains/inventory/countSessions/countReportMail';
import {
  buildStatsReportCsv,
  buildStatsReportMail,
  STATS_REPORT_FOOTNOTE,
  statsReportFileName,
  type StatsReportModel,
} from '@/lib/domains/stats/adminStatsReportExport';
import { formatStatsMoney, formatStatsPct } from '@/lib/domains/stats/adminStatsProfitability';

const PRINT_STYLE = `@media print {
  body * { visibility: hidden !important; }
  #admin-stats-report-print, #admin-stats-report-print * { visibility: visible !important; }
  #admin-stats-report-print {
    position: absolute;
    left: 0;
    top: 0;
    width: 100%;
    background: #fff;
    color: #000;
  }
}`;

export function AdminStatsReportActions({
  model,
  defaultEmail: defaultEmailProp,
  children,
}: {
  model: StatsReportModel;
  defaultEmail: string | null;
  children?: React.ReactNode;
}) {
  const [defaultEmail, setDefaultEmail] = useState<string | null>(defaultEmailProp);
  const [emailOpen, setEmailOpen] = useState(false);
  const [emailTo, setEmailTo] = useState(defaultEmail ?? '');

  useEffect(() => {
    setDefaultEmail(defaultEmailProp);
    setEmailTo(defaultEmailProp ?? '');
  }, [defaultEmailProp]);

  useEffect(() => {
    if (defaultEmailProp != null) return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch('/api/admin/settings', { cache: 'no-store' });
        const json = (await res.json().catch(() => null)) as {
          settings?: { storeName?: string; countReportEmail?: string | null };
        } | null;
        if (cancelled) return;
        const email = json?.settings?.countReportEmail ?? null;
        setDefaultEmail(email);
        setEmailTo((current) => (current ? current : email ?? ''));
      } catch {
        /* tolerate failure */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [defaultEmailProp]);

  const mail = useMemo(() => buildStatsReportMail(model), [model]);
  const compose = useMemo(
    () =>
      buildCountReportCompose({
        to: emailTo,
        subject: mail.subject,
        headerLines: mail.headerLines,
        lineEntries: mail.lineEntries,
      }),
    [emailTo, mail]
  );

  const bodyPreview = useMemo(() => {
    if (!compose.ok) return '';
    const included = mail.lineEntries.slice(0, compose.includedLines);
    const dropped = mail.lineEntries.length - compose.includedLines;
    const note = dropped > 0 ? COUNT_REPORT_TRUNCATED_NOTE(dropped) : null;
    return [mail.headerLines.join('\n'), ...included, note].filter(Boolean).join('\n');
  }, [compose, mail]);

  const isoDate = new Date().toISOString().slice(0, 10);
  const csvName = statsReportFileName(model.periodLabel, isoDate);

  const downloadCsv = () => {
    const blob = new Blob(['\uFEFF', buildStatsReportCsv(model)], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = csvName;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const kpis = [
    model.storeRows.find((r) => r.label === 'Net sales'),
    model.storeRows.find((r) => r.label === 'Gross profit (before shrink)'),
    model.storeRows.find((r) => r.label === 'Total shrink'),
    model.storeRows.find((r) => r.label === 'Gross profit after shrink'),
  ];

  return (
    <>
      <style>{PRINT_STYLE}</style>
      <div className="no-print flex flex-col gap-2 pb-3">
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
          <Button type="button" variant="secondary" className="min-h-11 w-full sm:w-auto" onClick={() => window.print()}>
            Print / PDF
          </Button>
          <Button type="button" variant="secondary" className="min-h-11 w-full sm:w-auto" onClick={downloadCsv}>
            CSV
          </Button>
          <Button
            type="button"
            variant="secondary"
            className="min-h-11 w-full sm:w-auto"
            onClick={() => setEmailOpen((open) => !open)}
          >
            Email
          </Button>
        </div>
        {emailOpen ? (
          <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-900/60 p-3">
            <label className="block text-xs font-bold text-slate-400">
              To
              <input
                type="email"
                inputMode="email"
                autoComplete="email"
                maxLength={320}
                value={emailTo}
                onChange={(event) => setEmailTo(event.target.value)}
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
              Subject: <span className="font-mono text-slate-200">{mail.subject}</span>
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
                {mail.lineEntries.length - compose.includedLines} lines were left out to fit the mail link. Use Print /
                PDF or CSV for full tables.
              </p>
            ) : null}
            <a
              href={compose.ok ? compose.mailtoUrl : undefined}
              className={`inline-flex min-h-11 items-center justify-center rounded-xl border px-4 text-sm font-bold ${
                compose.ok
                  ? 'border-emerald-500/40 bg-emerald-950/30 text-emerald-100'
                  : 'pointer-events-none border-slate-700 text-slate-500'
              }`}
            >
              Open mail app
            </a>
          </div>
        ) : null}
      </div>
      {children}
      <div
        id="admin-stats-report-print"
        className="hidden space-y-4 rounded-2xl border border-slate-800 bg-white p-4 text-black print:block print:border-0 print:p-6"
      >
        {model.storeName ? <p className="text-lg font-bold text-black">{model.storeName}</p> : null}
        <p className="text-base font-bold text-black">Stats Report</p>
        <p className="text-sm text-black">{model.periodLabel}</p>
        <p className="text-sm text-black">Printed {model.printedAtLabel}</p>
        <div className="grid grid-cols-2 gap-3 border-b border-slate-300 pb-3 print:grid-cols-4">
          {kpis.map((kpi) =>
            kpi ? (
              <div key={kpi.label}>
                <p className="text-xs font-bold uppercase text-slate-600">{kpi.label}</p>
                <p className="text-lg font-bold text-black">{formatStatsMoney(kpi.usd)}</p>
                {kpi.pct != null ? <p className="text-xs text-black">{formatStatsPct(kpi.pct)} of sales</p> : null}
              </div>
            ) : null
          )}
        </div>
        <PrintStoreTable model={model} />
        <div className="rounded border border-slate-300 p-3 text-sm text-black">
          <p className="font-bold">Rescued (memo · outside P&amp;L)</p>
          <p>
            {formatStatsMoney(model.storeRows.find((r) => r.label === 'Rescued')?.usd ?? null)} · Recovery{' '}
            {formatStatsPct(model.storeRows.find((r) => r.label === 'Recovery rate')?.pct ?? null)}
          </p>
        </div>
        <PrintDepartmentTable model={model} />
        <p className="text-xs text-black">{STATS_REPORT_FOOTNOTE}</p>
      </div>
    </>
  );
}

function PrintStoreTable({ model }: { model: StatsReportModel }) {
  return (
    <table className="w-full text-left text-sm text-black">
      <thead>
        <tr className="border-b border-slate-300">
          <th className="py-1 pr-2">Metric</th>
          <th className="py-1 pr-2 text-right">Amount (CAD)</th>
          <th className="py-1 text-right">% of sales</th>
        </tr>
      </thead>
      <tbody>
        {model.storeRows.map((row) => (
          <tr key={row.label} className="border-t border-slate-200">
            <td className="py-1 pr-2">{row.label}</td>
            <td className="py-1 pr-2 text-right font-mono tabular-nums">{formatStatsMoney(row.usd)}</td>
            <td className="py-1 text-right font-mono tabular-nums">{formatStatsPct(row.pct)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function PrintDepartmentTable({ model }: { model: StatsReportModel }) {
  return (
    <table className="w-full text-left text-xs text-black">
      <thead>
        <tr className="border-b border-slate-300">
          <th className="py-1 pr-1">Department</th>
          <th className="py-1 pr-1 text-right">Sales</th>
          <th className="py-1 pr-1 text-right">Margin</th>
          <th className="py-1 pr-1 text-right">Discard</th>
          <th className="py-1 pr-1 text-right">Scrap</th>
          <th className="py-1 pr-1 text-right">After waste</th>
          <th className="py-1 text-right">After margin</th>
        </tr>
      </thead>
      <tbody>
        {model.departments.map((row) => (
          <tr key={row.label} className="border-t border-slate-200">
            <td className="py-1 pr-1">{row.label}</td>
            <td className="py-1 pr-1 text-right font-mono tabular-nums">
              {formatStatsMoney(row.sales.usd)} / {formatStatsPct(row.salesShare.pct)}
            </td>
            <td className="py-1 pr-1 text-right font-mono tabular-nums">
              {formatStatsMoney(row.grossProfit.usd)} / {formatStatsPct(row.margin.pct)}
            </td>
            <td className="py-1 pr-1 text-right font-mono tabular-nums">{formatStatsMoney(row.discard.usd)}</td>
            <td className="py-1 pr-1 text-right font-mono tabular-nums">{formatStatsMoney(row.scrap.usd)}</td>
            <td className="py-1 pr-1 text-right font-mono tabular-nums">{formatStatsMoney(row.afterWasteProfit.usd)}</td>
            <td className="py-1 text-right font-mono tabular-nums">{formatStatsPct(row.afterWasteMargin.pct)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}