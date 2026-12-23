'use client';

import Link from 'next/link';
import React, { useEffect, useMemo, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { cn } from '@/lib/utils/cn';
import { buildCountReportCompose, COUNT_REPORT_TRUNCATED_NOTE } from '@/lib/domains/inventory/countSessions/countReportMail';
import {
  buildStatsReportCsv,
  buildStatsReportMail,
  STATS_REPORT_DEPARTMENT_NOTE,
  STATS_REPORT_FOOTNOTE,
  statsReportBalanceMemoItems,
  statsReportDepartmentTotal,
  statsReportFileDate,
  statsReportFileName,
  statsReportPrintPnlRows,
  type StatsReportModel,
} from '@/lib/domains/stats/adminStatsReportExport';
import { formatStatsMoney, formatStatsPct } from '@/lib/domains/stats/adminStatsProfitability';

const PRINT_STYLE = `@page { size: Letter; margin: 0.45in; }
@media print {
  body * { visibility: hidden !important; }
  #admin-stats-report-print, #admin-stats-report-print * { visibility: visible !important; }
  #admin-stats-report-print {
    position: absolute;
    left: 0;
    top: 0;
    width: 100%;
    background: #fff;
    color: #000;
    font-size: 11.5px;
    line-height: 1.32;
  }
  #admin-stats-report-print table,
  #admin-stats-report-print tr { break-inside: avoid; }
  #admin-stats-report-print p { orphans: 3; widows: 3; }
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

  const csvName = statsReportFileName(model.periodLabel, statsReportFileDate(new Date()));

  const downloadCsv = () => {
    const blob = new Blob(['\uFEFF', buildStatsReportCsv(model)], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = csvName;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  return (
    <>
      <style>{PRINT_STYLE}</style>
      <div className="no-print flex flex-col gap-2 pb-3">
        <div className="grid grid-cols-3 gap-2 sm:flex sm:flex-wrap">
          <Button
            type="button"
            variant="secondary"
            className={cn(
              'min-h-11 w-full border border-slate-800 bg-transparent text-slate-300 hover:bg-slate-800/50 sm:w-auto'
            )}
            onClick={() => window.print()}
          >
            Print / PDF
          </Button>
          <Button
            type="button"
            variant="secondary"
            className={cn(
              'min-h-11 w-full border border-slate-800 bg-transparent text-slate-300 hover:bg-slate-800/50 sm:w-auto'
            )}
            onClick={downloadCsv}
          >
            CSV
          </Button>
          <Button
            type="button"
            variant="secondary"
            className={cn(
              'min-h-11 w-full border border-slate-800 bg-transparent text-slate-300 hover:bg-slate-800/50 sm:w-auto'
            )}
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
        className="hidden space-y-4 rounded-2xl border border-slate-800 bg-white p-4 text-black print:block print:border-0 print:space-y-3 print:p-0"
      >
        <div className="flex items-end justify-between border-b border-slate-300 pb-2">
          <div>
            {model.storeName ? <p className="text-[17px] font-bold text-black">{model.storeName}</p> : null}
            <p className="text-[12.5px] font-semibold text-slate-700">General Store &amp; Department Report</p>
          </div>
          <div className="text-right text-[10.5px] text-slate-600">
            <p className="font-bold text-black">{model.periodLabel}</p>
            <p>Printed {model.printedAtLabel}</p>
          </div>
        </div>
        <p className="text-[11px] font-bold uppercase tracking-wider text-slate-700">
          1. General Store Metrics (P&amp;L)
        </p>
        <PrintStoreTable model={model} />
        <div className="grid grid-cols-3 gap-2 break-inside-avoid rounded border border-slate-300 bg-slate-50 p-2">
          {statsReportBalanceMemoItems(model).map((item) => (
            <div key={item.key}>
              <p className="text-[9.5px] font-semibold uppercase tracking-wide text-slate-600">{item.label}</p>
              <p className="text-[13px] font-bold text-black">{formatStatsMoney(item.usd)}</p>
              <p className="text-[9.5px] text-slate-500">{item.caption}</p>
            </div>
          ))}
        </div>
        <p className="text-[11px] font-bold uppercase tracking-wider text-slate-700">2. Metrics by Department</p>
        <PrintDepartmentTable model={model} />
        <p className="border-t border-slate-200 pt-2 text-[9.5px] text-slate-500">{STATS_REPORT_FOOTNOTE}</p>
      </div>
    </>
  );
}

function PrintStoreTable({ model }: { model: StatsReportModel }) {
  const rows = statsReportPrintPnlRows(model);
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
        {rows.map((row) => (
          <tr
            key={row.key}
            className={
              row.emphasis === 'subtotal'
                ? 'border-y border-slate-400 bg-slate-50 font-bold'
                : row.emphasis === 'total'
                  ? 'border-y-2 border-slate-600 font-bold'
                  : 'border-t border-slate-200'
            }
          >
            <td className="py-1 pr-2">
              {row.label}
              {row.subLine ? (
                <span className="block text-[9.5px] font-normal text-slate-500">{row.subLine}</span>
              ) : null}
            </td>
            <td className="py-1 pr-2 text-right font-mono tabular-nums">{formatStatsMoney(row.usd)}</td>
            <td className="py-1 text-right font-mono tabular-nums">{formatStatsPct(row.pct)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function PrintDepartmentTable({ model }: { model: StatsReportModel }) {
  const total = model.departments.length > 0 ? statsReportDepartmentTotal(model) : null;
  return (
    <>
      <table className="w-full text-left text-xs text-black">
        <thead>
          <tr className="border-b border-slate-300">
            <th className="py-1 pr-1">Department</th>
            <th className="py-1 pr-1 text-right">Sales / Share</th>
            <th className="py-1 pr-1 text-right">Gross profit / Margin</th>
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
              <td className="py-1 pr-1 text-right font-mono tabular-nums">
                {formatStatsMoney(row.afterWasteProfit.usd)}
              </td>
              <td className="py-1 text-right font-mono tabular-nums">{formatStatsPct(row.afterWasteMargin.pct)}</td>
            </tr>
          ))}
          {total ? (
            <tr className="border-y-2 border-slate-600 font-bold">
              <td className="py-1 pr-1">{total.label}</td>
              <td className="py-1 pr-1 text-right font-mono tabular-nums">
                {formatStatsMoney(total.sales.usd)} / {formatStatsPct(total.salesShare.pct)}
              </td>
              <td className="py-1 pr-1 text-right font-mono tabular-nums">
                {formatStatsMoney(total.grossProfit.usd)} / {formatStatsPct(total.margin.pct)}
              </td>
              <td className="py-1 pr-1 text-right font-mono tabular-nums">{formatStatsMoney(total.discard.usd)}</td>
              <td className="py-1 pr-1 text-right font-mono tabular-nums">{formatStatsMoney(total.scrap.usd)}</td>
              <td className="py-1 pr-1 text-right font-mono tabular-nums">
                {formatStatsMoney(total.afterWasteProfit.usd)}
              </td>
              <td className="py-1 text-right font-mono tabular-nums">{formatStatsPct(total.afterWasteMargin.pct)}</td>
            </tr>
          ) : null}
        </tbody>
      </table>
      {total ? <p className="text-[10px] text-slate-600">{STATS_REPORT_DEPARTMENT_NOTE}</p> : null}
    </>
  );
}