'use client';

import React, { useId, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Card, CardBody } from '@/components/ui/Card';
import {
  pendingInvoiceAgeLabel,
  pendingInvoiceStatusLabel,
  pendingInvoiceTitle,
  type PendingInvoiceQueueItem,
  type PendingInvoiceStatus,
} from '@/lib/domains/receiving/pendingInvoiceQueue';
import {
  countPendingInvoicesWithStatus,
  PENDING_INVOICE_EXPANDED_HELPER,
  pendingInvoiceCollapsedHelper,
  pendingInvoiceSummaryPillLabel,
} from '@/lib/domains/ui/pendingInvoiceDropdown';
import { cn } from '@/lib/utils/cn';

function statusPillClass(status: PendingInvoiceStatus): string {
  if (status === 'ready') return 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200';
  if (status === 'scanning') return 'border-amber-500/40 bg-amber-500/10 text-amber-200';
  return 'border-rose-500/40 bg-rose-500/10 text-rose-200';
}

function openLabel(status: PendingInvoiceStatus): string {
  if (status === 'ready') return 'Review & receive';
  if (status === 'scanning') return 'Check scan';
  return 'Retry pages';
}

function metaLine(item: PendingInvoiceQueueItem): string {
  const parts: string[] = [];
  if (item.invoiceNumber.trim()) parts.push(`Invoice # ${item.invoiceNumber.trim()}`);
  if (item.invoiceDate.trim()) parts.push(item.invoiceDate.trim());
  if (item.lineCount > 0) parts.push(`${item.lineCount} lines`);
  if (item.postedLineCount > 0) parts.push(`${item.postedLineCount} already posted`);
  return parts.join(' · ');
}

export function PendingInvoiceQueue({
  items,
  openingDraftId,
  discardingDraftId,
  error,
  onOpen,
  onDiscard,
  canDiscard = true,
}: {
  items: PendingInvoiceQueueItem[];
  openingDraftId: string | null;
  discardingDraftId: string | null;
  error: string | null;
  onOpen: (item: PendingInvoiceQueueItem) => void;
  onDiscard: (item: PendingInvoiceQueueItem) => void;
  canDiscard?: boolean;
}) {
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const listId = useId();

  if (items.length === 0 && !error) return null;

  const statuses = items.map((item) => item.status);
  const readyCount = countPendingInvoicesWithStatus(statuses, 'ready');
  const failedCount = countPendingInvoicesWithStatus(statuses, 'failed');
  const summaryLabel = pendingInvoiceSummaryPillLabel(readyCount, failedCount);
  const summaryStatus: PendingInvoiceStatus | null =
    summaryLabel && readyCount > 0 ? 'ready' : summaryLabel ? 'failed' : null;

  return (
    <Card className="mt-4 border-slate-800 bg-slate-900/40">
      <CardBody className="space-y-3">
        <h2>
          <button
            type="button"
            className="flex min-h-11 w-full min-w-0 items-center gap-2 text-left"
            aria-expanded={open}
            aria-controls={open ? listId : undefined}
            onClick={() => setOpen((prev) => !prev)}
          >
            {open ? (
              <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" aria-hidden />
            ) : (
              <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" aria-hidden />
            )}
            <span className="text-base font-semibold text-slate-100">Pending invoices</span>
            {items.length > 0 ? (
              <span className="shrink-0 rounded-full border border-slate-700 bg-slate-950 px-2 py-0.5 text-xs font-mono text-slate-300">
                {items.length}
              </span>
            ) : null}
            {!open && summaryLabel && summaryStatus ? (
              <span
                className={cn(
                  'ml-auto shrink-0 rounded-full border px-2 py-0.5 text-xs font-semibold',
                  statusPillClass(summaryStatus)
                )}
              >
                {summaryLabel}
              </span>
            ) : null}
          </button>
        </h2>
        <p className="text-xs text-slate-500">
          {open ? PENDING_INVOICE_EXPANDED_HELPER : pendingInvoiceCollapsedHelper(canDiscard)}
        </p>
        {error ? (
          <p className="text-xs text-amber-200" role="alert">
            {error}
          </p>
        ) : null}
        {open ? (
          <ul id={listId} className="space-y-3" aria-live="polite">
            {items.map((item) => {
              const busyOpen = openingDraftId === item.draftId;
              const busyDiscard = discardingDraftId === item.draftId;
              const confirming = confirmingId === item.draftId;
              const scanner =
                item.ownedByViewer ? 'you' : item.scannedByName?.trim() || 'a teammate';
              const meta = metaLine(item);

              return (
                <li
                  key={item.draftId}
                  className="rounded-xl border border-slate-800 bg-slate-950/50 p-3 space-y-2"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium text-slate-100">{pendingInvoiceTitle(item)}</p>
                      {meta ? <p className="mt-0.5 text-xs text-slate-400">{meta}</p> : null}
                      <p className="mt-0.5 text-xs text-slate-500">
                        Scanned by {scanner} · {pendingInvoiceAgeLabel(item.createdAt)}
                        {item.status === 'ready' ? (
                          <span className="text-emerald-300"> · Waiting for manager</span>
                        ) : null}
                      </p>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1">
                      {(item.priceJumpCount ?? 0) > 0 ? (
                        <span className="rounded-full border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-xs font-semibold text-amber-200">
                          ⚠ {item.priceJumpCount} price jumps
                        </span>
                      ) : null}
                      {item.status !== 'ready' ? (
                        <span
                          className={cn(
                            'rounded-full border px-2 py-0.5 text-xs font-semibold',
                            statusPillClass(item.status)
                          )}
                        >
                          {pendingInvoiceStatusLabel(item.status)}
                        </span>
                      ) : null}
                    </div>
                  </div>
                  {confirming && canDiscard ? (
                    <div className="space-y-2 rounded-lg border border-slate-800 bg-slate-900/60 p-3">
                      <p className="text-xs text-slate-300">
                        Discard this invoice? It leaves the queue. Nothing posted is deleted.
                      </p>
                      <div className="flex gap-2">
                        <Button
                          variant="secondary"
                          className="min-h-11 flex-1 text-xs"
                          disabled={busyDiscard}
                          onClick={() => {
                            onDiscard(item);
                            setConfirmingId(null);
                          }}
                        >
                          Yes, discard
                        </Button>
                        <Button
                          variant="secondary"
                          className="min-h-11 flex-1 text-xs"
                          disabled={busyDiscard}
                          onClick={() => setConfirmingId(null)}
                        >
                          Keep
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex gap-2">
                      <Button
                        className="min-h-11 flex-1 bg-emerald-400 text-slate-950 hover:bg-emerald-300"
                        disabled={busyOpen || busyDiscard}
                        onClick={() => onOpen(item)}
                      >
                        {busyOpen ? 'Opening…' : openLabel(item.status)}
                      </Button>
                      {canDiscard ? (
                        <Button
                          variant="secondary"
                          className="min-h-11 shrink-0"
                          disabled={busyOpen || busyDiscard}
                          onClick={() => setConfirmingId(item.draftId)}
                        >
                          Discard
                        </Button>
                      ) : null}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        ) : null}
      </CardBody>
    </Card>
  );
}