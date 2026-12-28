'use client';

import React, { useMemo, useState } from 'react';
import { Truck } from 'lucide-react';
import { CATALOG_DEPARTMENTS, departmentLabel } from '@/lib/domains/inventory/inventoryCatalog';
import { FOOD_TRANSFER_DEPARTMENTS } from '@/lib/domains/inventory/productionDepartmentTransfers';
import type { PendingProductionTransferRow } from '@/lib/domains/inventory/productionDepartmentTransfers';
import type { StockLevel } from '@/lib/domains/inventory/stock';
import { createClientMutationId } from '@/lib/offline/queue';
import { Department } from '@prisma/client';

const SEND_DESTINATIONS = CATALOG_DEPARTMENTS.filter((code) =>
  FOOD_TRANSFER_DEPARTMENTS.includes(code as Department)
);

export function ProductionDepartmentSendControl({
  rows,
  pendingTransfers,
  onTransfersChange,
  onError,
  onSuccess,
}: {
  rows: StockLevel[];
  pendingTransfers: PendingProductionTransferRow[];
  onTransfersChange: (rows: PendingProductionTransferRow[]) => void;
  onError: (message: string) => void;
  onSuccess: (message: string, level: StockLevel) => void;
}) {
  const [productId, setProductId] = useState('');
  const [destinationDepartment, setDestinationDepartment] = useState<string>('DELI_KITCHEN');
  const [quantity, setQuantity] = useState('');
  const [busy, setBusy] = useState(false);

  const options = useMemo(
    () =>
      rows
        .filter((row) => (row.productionQty ?? 0) > 0)
        .sort((a, b) => a.name.localeCompare(b.name)),
    [rows]
  );

  const selected = options.find((row) => row.productId === productId);

  const submit = async () => {
    const qty = Number(quantity);
    if (!productId || !Number.isFinite(qty) || qty <= 0) {
      onError('Choose a product and a positive quantity.');
      return;
    }
    setBusy(true);
    try {
      const response = await fetch('/api/inventory/production-department-transfers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          productId,
          destinationDepartment,
          quantity: qty,
          clientMutationId: createClientMutationId(),
        }),
      });
      const json = (await response.json().catch(() => null)) as {
        success?: boolean;
        error?: string;
        pendingTransfers?: PendingProductionTransferRow[];
      } | null;
      if (!response.ok || !json?.success || !json.pendingTransfers) {
        onError(json?.error ?? 'Send failed.');
        return;
      }
      onTransfersChange(json.pendingTransfers);
      if (selected) {
        onSuccess(
          `Sent ${qty} units to ${departmentLabel(destinationDepartment)} (pending confirmation).`,
          selected
        );
      }
      setQuantity('');
    } catch {
      onError('Network error while sending.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="border-t border-slate-800 px-4 py-3">
      <div className="mb-2 flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-cyan-300">
        <Truck className="h-3.5 w-3.5" />
        Send to food department
      </div>
      <div className="grid gap-2 sm:grid-cols-3">
        <select
          className="min-h-11 rounded-lg border border-slate-700 bg-slate-900 px-2 text-sm text-slate-100"
          value={productId}
          onChange={(e) => {
            setProductId(e.target.value);
            const row = options.find((r) => r.productId === e.target.value);
            if (row) setDestinationDepartment(row.department);
          }}
        >
          <option value="">Select SKU…</option>
          {options.map((row) => (
            <option key={row.productId} value={row.productId}>
              {row.name} ({row.productionQty ?? 0} in production)
            </option>
          ))}
        </select>
        <select
          className="min-h-11 rounded-lg border border-slate-700 bg-slate-900 px-2 text-sm text-slate-100"
          value={destinationDepartment}
          onChange={(e) => setDestinationDepartment(e.target.value)}
        >
          {SEND_DESTINATIONS.map((code) => (
            <option key={code} value={code}>
              {departmentLabel(code)}
            </option>
          ))}
        </select>
        <div className="flex gap-2">
          <input
            type="number"
            min={0}
            step="any"
            placeholder="Qty"
            className="min-h-11 w-full rounded-lg border border-slate-700 bg-slate-900 px-2 text-sm text-slate-100"
            value={quantity}
            onChange={(e) => setQuantity(e.target.value)}
          />
          <button
            type="button"
            disabled={busy || !selected}
            onClick={() => void submit()}
            className="min-h-11 shrink-0 rounded-lg bg-cyan-700 px-3 text-xs font-bold text-white disabled:opacity-40"
          >
            Send
          </button>
        </div>
      </div>
      {pendingTransfers.length > 0 ? (
        <p className="mt-2 text-[11px] text-slate-400">
          {pendingTransfers.length} pending send{pendingTransfers.length === 1 ? '' : 's'} awaiting
          department confirmation.
        </p>
      ) : null}
    </div>
  );
}