'use client';

import React, { useMemo, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Card, CardBody } from '@/components/ui/Card';
import { computeLineReceiveStatus } from '@/lib/domains/orders/receiveAgainstOrderMath';
import type { OrderInvoiceMatch } from '@/lib/domains/orders/orderInvoiceMatch';
import type { PendingInvoiceQueueItem } from '@/lib/domains/receiving/pendingInvoiceQueue';
import type { ReceivingLog } from '@/lib/domains/receiving/yieldPricing';

export type ReceiveAgainstOrderLine = {
  productId: string;
  itemName: string;
  orderedCases: number;
  lastKnownCaseCost: number;
};

export type ReceiveAgainstOpenOrder = {
  id: string;
  supplierId: string | null;
  supplierName: string;
  status: string;
  createdAt: string;
  updatedAt: string;
  itemCount: number;
  lines: ReceiveAgainstOrderLine[];
};

type LinkedInvoiceDraft = {
  ocrDraftId?: string;
  invoiceNumber?: string;
  invoiceDate?: string;
  invoiceLines: {
    productId: string | null;
    itemName: string;
    invoicedCases: number;
    caseCost: number;
  }[];
};

type Step = 'idle' | 'confirm' | 'attach' | 'match';

function orderDayLabel(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'America/Toronto',
  });
}

function chipClass(status: string): string {
  if (status === 'as_ordered') return 'border-emerald-800/60 bg-emerald-950/40 text-emerald-200';
  if (status === 'extra') return 'border-sky-800/60 bg-sky-950/40 text-sky-200';
  if (status === 'short') return 'border-amber-800/60 bg-amber-950/40 text-amber-200';
  return 'border-rose-800/60 bg-rose-950/40 text-rose-200';
}

function invoiceFromLogs(logs: readonly ReceivingLog[], draftId: string): LinkedInvoiceDraft | null {
  if (!draftId && logs.length === 0) return null;
  const invoiceLines = logs
    .filter((log) => log.itemName)
    .map((log) => ({
      productId: log.productId?.trim() || null,
      itemName: log.matchedProductName?.trim() || log.itemName,
      invoicedCases: Number.isFinite(log.casesReceived) ? log.casesReceived : 0,
      caseCost: Number.isFinite(log.caseCost) ? log.caseCost : 0,
    }));
  if (invoiceLines.length === 0 && !draftId) return null;
  return {
    ocrDraftId: draftId || logs.find((log) => log.draftId)?.draftId,
    invoiceNumber: logs.find((log) => log.invoiceNumber)?.invoiceNumber,
    invoiceDate: logs.find((log) => log.invoiceDate)?.invoiceDate,
    invoiceLines,
  };
}

export function ReceiveAgainstOrder({
  order,
  supplierName,
  pending,
  scannedLogs,
  openDraftId,
  canPost,
  onDismiss,
  onOpenScanSheet,
  onOpenPendingDraft,
}: {
  order: ReceiveAgainstOpenOrder | null;
  supplierName: string;
  pending: PendingInvoiceQueueItem[];
  scannedLogs: ReceivingLog[];
  openDraftId: string;
  canPost: boolean;
  onDismiss: () => void;
  onOpenScanSheet: () => void;
  onOpenPendingDraft: (item: PendingInvoiceQueueItem) => void;
}) {
  const [step, setStep] = useState<Step>('idle');
  const [received, setReceived] = useState<Record<string, number>>({});
  const [linked, setLinked] = useState<LinkedInvoiceDraft | null>(null);
  const [match, setMatch] = useState<OrderInvoiceMatch | null>(null);
  const [orderStatus, setOrderStatus] = useState<string>('');
  const [shortfall, setShortfall] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [creditRecorded, setCreditRecorded] = useState(false);
  const [ignoreInvoiceLink, setIgnoreInvoiceLink] = useState(false);
  const [postedOrderId, setPostedOrderId] = useState<string | null>(null);

  const activeInvoice = useMemo(() => {
    if (ignoreInvoiceLink) return linked;
    return linked ?? invoiceFromLogs(scannedLogs, openDraftId);
  }, [ignoreInvoiceLink, linked, scannedLogs, openDraftId]);

  const matchingPending = pending.filter(
    (item) => item.vendorName.trim().toLowerCase() === supplierName.trim().toLowerCase()
  );

  if (!order) return null;

  const startReceive = (attachInvoice: boolean) => {
    const next: Record<string, number> = {};
    for (const line of order.lines) next[line.productId] = line.orderedCases;
    setReceived(next);
    setStep('confirm');
    setError(null);
    if (!attachInvoice) {
      setLinked(null);
      return;
    }
    const fromScan = invoiceFromLogs(scannedLogs, openDraftId);
    if (fromScan) setLinked(fromScan);
  };

  const linkInvoiceFirst = async () => {
    if (!canPost) return;
    const fromScan = invoiceFromLogs(scannedLogs, openDraftId);
    setBusy(true);
    setError(null);
    try {
      const response = await fetch('/api/orders/receive-against-order', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'link_invoice',
          purchaseOrderId: order.id,
          linkedInvoice: {
            ocrDraftId: fromScan?.ocrDraftId || openDraftId || undefined,
            invoiceNumber: fromScan?.invoiceNumber,
            invoiceDate: fromScan?.invoiceDate,
          },
        }),
      });
      const json = (await response.json()) as { success?: boolean; error?: string };
      if (!response.ok || !json.success) {
        setError(json.error ?? 'The invoice could not be linked to this order.');
        return;
      }
      if (fromScan) setLinked(fromScan);
      startReceive(true);
    } catch {
      setError('The invoice could not be linked to this order.');
    } finally {
      setBusy(false);
    }
  };

  const confirmAll = () => {
    const next: Record<string, number> = {};
    for (const line of order.lines) next[line.productId] = line.orderedCases;
    setReceived(next);
  };

  const bump = (productId: string, delta: number) => {
    setReceived((current) => {
      const value = Math.max(0, (current[productId] ?? 0) + delta);
      return { ...current, [productId]: value };
    });
  };

  const postConfirm = async (invoice: LinkedInvoiceDraft | null, closeWithoutInvoice: boolean) => {
    if (!canPost) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch('/api/orders/receive-against-order', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'confirm',
          purchaseOrderId: order.id,
          receivedLines: order.lines.map((line) => ({
            productId: line.productId,
            receivedCases: received[line.productId] ?? 0,
          })),
          closeWithoutInvoice,
          linkedInvoice: invoice
            ? {
                ocrDraftId: invoice.ocrDraftId,
                invoiceNumber: invoice.invoiceNumber,
                invoiceDate: invoice.invoiceDate,
              }
            : undefined,
        }),
      });
      const json = (await response.json()) as {
        success?: boolean;
        error?: string;
        match?: OrderInvoiceMatch;
        orderStatus?: string;
      };
      if (!response.ok || !json.success || !json.match) {
        setError(json.error ?? 'The delivery could not be confirmed.');
        return;
      }
      setMatch(json.match);
      setOrderStatus(json.orderStatus ?? json.match.orderStatus);
      setShortfall(json.match.shortfallItemCount);
      setPostedOrderId(order.id);
      setStep('match');
    } catch {
      setError('The delivery could not be confirmed.');
    } finally {
      setBusy(false);
    }
  };

  const onConfirmDelivery = () => {
    if (activeInvoice) {
      void postConfirm(activeInvoice, false);
      return;
    }
    setStep('attach');
  };

  const requestCredit = async () => {
    if (!canPost || !postedOrderId) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch('/api/orders/receive-against-order', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'request_credit', purchaseOrderId: postedOrderId }),
      });
      const json = (await response.json()) as { success?: boolean; error?: string };
      if (!response.ok || !json.success) {
        setError(json.error ?? 'The credit request could not be saved.');
        return;
      }
      setCreditRecorded(true);
    } catch {
      setError('The credit request could not be saved.');
    } finally {
      setBusy(false);
    }
  };

  const showInvoiceBanner =
    step === 'idle' &&
    !ignoreInvoiceLink &&
    Boolean(openDraftId || scannedLogs.length > 0);

  return (
    <div className="mt-3 space-y-3">
      {step === 'idle' ? (
        <Card className="border-emerald-800/50 bg-slate-900/70">
          <CardBody className="space-y-3 py-4">
            <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-300">
              Open order · {orderDayLabel(order.updatedAt)} · {order.itemCount} items
            </p>
            <p className="text-sm font-semibold text-slate-100">{order.supplierName || supplierName}</p>
            {showInvoiceBanner ? (
              <div className="rounded-xl border border-slate-700 bg-slate-950/60 px-3 py-3">
                <p className="text-sm text-slate-200">Link to order from {orderDayLabel(order.updatedAt)}?</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <Button
                    variant="success"
                    className="py-2 text-xs"
                    onClick={() => void linkInvoiceFirst()}
                    disabled={!canPost || busy}
                  >
                    Link to order
                  </Button>
                  <Button
                    variant="ghost"
                    className="py-2 text-xs"
                    onClick={() => {
                      setIgnoreInvoiceLink(true);
                      setLinked(null);
                    }}
                  >
                    Ignore
                  </Button>
                </div>
              </div>
            ) : (
              <>
                <Button
                  variant="success"
                  className="w-full py-3"
                  onClick={() => startReceive(false)}
                  disabled={!canPost}
                >
                  Receive this order
                </Button>
                <button
                  type="button"
                  className="text-xs text-slate-400 underline"
                  onClick={onDismiss}
                >
                  or receive without an order
                </button>
              </>
            )}
          </CardBody>
        </Card>
      ) : null}

      {step === 'confirm' ? (
        <Card className="border-slate-800 bg-slate-900/70">
          <CardBody className="space-y-3 py-4">
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
              Receive · Against order
            </p>
            <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-300">Step 2</p>
            <h2 className="text-lg font-bold text-slate-100">Confirm delivery</h2>
            <Button variant="secondary" className="w-full py-2 text-xs" onClick={confirmAll} disabled={!canPost}>
              ✓ Confirm all as ordered
            </Button>
            <ul className="space-y-2">
              {order.lines.map((line) => {
                const qty = received[line.productId] ?? 0;
                const status = computeLineReceiveStatus(line.orderedCases, qty);
                return (
                  <li key={line.productId} className="rounded-xl border border-slate-800 bg-slate-950/50 px-3 py-3">
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-sm font-semibold text-slate-100">{line.itemName}</p>
                      <span className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${chipClass(status.status)}`}>
                        {status.label}
                      </span>
                    </div>
                    <p className="mt-1 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                      Ordered {line.orderedCases} case{line.orderedCases === 1 ? '' : 's'}
                    </p>
                    <div className="mt-2 flex items-center gap-2">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Received</span>
                      <button
                        type="button"
                        className="h-11 w-11 rounded-xl border border-slate-700 bg-slate-900 text-lg text-slate-100"
                        onClick={() => bump(line.productId, -1)}
                        disabled={!canPost}
                        aria-label={`Decrease received cases for ${line.itemName}`}
                      >
                        −
                      </button>
                      <span className="min-w-8 text-center text-sm font-bold text-slate-100">{qty}</span>
                      <button
                        type="button"
                        className="h-11 w-11 rounded-xl border border-slate-700 bg-slate-900 text-lg text-slate-100"
                        onClick={() => bump(line.productId, 1)}
                        disabled={!canPost}
                        aria-label={`Increase received cases for ${line.itemName}`}
                      >
                        +
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
            {error ? <p className="text-sm text-rose-300">{error}</p> : null}
            <Button variant="success" className="w-full py-3" onClick={onConfirmDelivery} disabled={!canPost || busy}>
              Confirm delivery
            </Button>
            <Button
              variant="secondary"
              className="w-full py-2 text-xs"
              onClick={() => void postConfirm(null, true)}
              disabled={!canPost || busy}
            >
              Close without invoice
            </Button>
          </CardBody>
        </Card>
      ) : null}

      {step === 'attach' ? (
        <Card className="border-slate-800 bg-slate-900/70">
          <CardBody className="space-y-3 py-4">
            <h2 className="text-lg font-bold text-slate-100">Attach the invoice</h2>
            <Button variant="success" className="w-full py-3" onClick={onOpenScanSheet} disabled={!canPost}>
              Scan invoice
            </Button>
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Pending invoices</p>
            {matchingPending.length === 0 ? (
              <p className="text-sm text-slate-400">No pending invoices for this supplier.</p>
            ) : (
              <ul className="space-y-2">
                {matchingPending.map((item) => (
                  <li key={item.draftId}>
                    <button
                      type="button"
                      className="w-full rounded-xl border border-slate-800 bg-slate-950/50 px-3 py-3 text-left text-sm text-slate-100"
                      onClick={() => {
                        setLinked({
                          ocrDraftId: item.draftId,
                          invoiceNumber: item.invoiceNumber,
                          invoiceDate: item.invoiceDate,
                          invoiceLines: [],
                        });
                        onOpenPendingDraft(item);
                      }}
                    >
                      {item.invoiceNumber || 'Pending invoice'} · {item.vendorName}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {activeInvoice ? (
              <Button
                variant="success"
                className="w-full py-3"
                onClick={() => void postConfirm(activeInvoice, false)}
                disabled={!canPost || busy}
              >
                Use this invoice
              </Button>
            ) : null}
            <Button
              variant="secondary"
              className="w-full py-2 text-xs"
              onClick={() => void postConfirm(null, true)}
              disabled={!canPost || busy}
            >
              Close without invoice
            </Button>
            {error ? <p className="text-sm text-rose-300">{error}</p> : null}
          </CardBody>
        </Card>
      ) : null}

      {step === 'match' && match ? (
        <Card className="border-slate-800 bg-slate-900/70">
          <CardBody className="space-y-3 py-4">
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
              Receive · Invoice match
            </p>
            <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-300">Step 3</p>
            <h2 className="text-lg font-bold text-slate-100">Check the invoice</h2>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs text-slate-200">
                <thead>
                  <tr className="text-[10px] uppercase tracking-wider text-slate-500">
                    <th className="py-2 pr-2">Item</th>
                    <th className="py-2 pr-2">Ordered</th>
                    <th className="py-2 pr-2">Invoiced</th>
                    <th className="py-2">Received</th>
                  </tr>
                </thead>
                <tbody>
                  {match.rows.map((row) => (
                    <tr
                      key={`${row.productId}-${row.itemName}`}
                      className={row.hasMismatch ? 'bg-amber-950/40 text-amber-100' : ''}
                    >
                      <td className="py-2 pr-2">{row.itemName}</td>
                      <td className="py-2 pr-2">{row.orderedCases}</td>
                      <td className="py-2 pr-2">{row.invoicedCases}</td>
                      <td className="py-2">{row.receivedCases}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="text-[10px] text-slate-500">Quantities in cases</p>
            {match.billedNotReceived.length > 0 ? (
              <div className="rounded-xl border border-rose-800/60 bg-rose-950/30 px-3 py-3">
                <p className="text-sm font-bold text-rose-200">⚠ Billed but not received</p>
                <ul className="mt-2 space-y-1 text-sm text-rose-100">
                  {match.billedNotReceived.map((item) => (
                    <li key={`${item.productId}-${item.itemName}`}>
                      {item.itemName} · {item.billedNotReceivedCases} case
                      {item.billedNotReceivedCases === 1 ? '' : 's'}
                    </li>
                  ))}
                </ul>
                <Button
                  variant="danger"
                  className="mt-3 w-full py-2 text-xs"
                  onClick={() => void requestCredit()}
                  disabled={!canPost || busy || creditRecorded}
                >
                  {creditRecorded ? 'Credit requested' : 'Request credit'}
                </Button>
              </div>
            ) : null}
            <div className="rounded-xl border border-slate-800 bg-slate-950/50 px-3 py-3">
              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Order status</p>
              <p className="mt-1 text-sm font-semibold text-slate-100">
                {orderStatus === 'PARTIALLY_RECEIVED' || match.orderStatus === 'PARTIALLY_RECEIVED'
                  ? `Partly received · ${shortfall || match.shortfallItemCount} item(s) roll to next order`
                  : 'Received'}
              </p>
            </div>
            {error ? <p className="text-sm text-rose-300">{error}</p> : null}
            <Button
              variant="success"
              className="w-full py-3"
              onClick={() => {
                setStep('idle');
                onDismiss();
              }}
            >
              Done
            </Button>
          </CardBody>
        </Card>
      ) : null}
    </div>
  );
}
