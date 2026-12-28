'use client';

import React, { useState } from 'react';
import { Inbox } from 'lucide-react';
import { departmentLabel } from '@/lib/domains/inventory/inventoryCatalog';
import type { PendingProductionTransferRow } from '@/lib/domains/inventory/productionDepartmentTransfers';
import type { StockLevel } from '@/lib/domains/inventory/stock';
import { applyStockLevelPatch } from '@/lib/domains/inventory/subInventoryView';
import { createClientMutationId } from '@/lib/offline/queue';

export function IncomingProductionTransfersPanel({
  pendingTransfers,
  departmentFilter,
  onTransfersChange,
  onLevelPatch,
  onError,
  onSuccess,
}: {
  pendingTransfers: PendingProductionTransferRow[];
  departmentFilter: string;
  onTransfersChange: (rows: PendingProductionTransferRow[]) => void;
  onLevelPatch?: (level: StockLevel) => void;
  onError: (message: string) => void;
  onSuccess: (message: string) => void;
}) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const rows =
    departmentFilter === 'ALL'
      ? pendingTransfers
      : pendingTransfers.filter(
          (row) => row.destinationDepartment === departmentFilter
        );

  if (rows.length === 0) return null;

  const confirm = async (transfer: PendingProductionTransferRow, quantityReceived: number) => {
    setBusyId(transfer.id);
    try {
      const response = await fetch(
        `/api/inventory/production-department-transfers/${transfer.id}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'confirm',
            quantityReceived,
            confirmMutationId: createClientMutationId(),
          }),
        }
      );
      const json = (await response.json().catch(() => null)) as {
        success?: boolean;
        error?: string;
        pendingTransfers?: PendingProductionTransferRow[];
        level?: StockLevel;
      } | null;
      if (!response.ok || !json?.success || !json.pendingTransfers) {
        onError(json?.error ?? 'Confirm failed.');
        return;
      }
      onTransfersChange(json.pendingTransfers);
      if (json.level && onLevelPatch) onLevelPatch(json.level);
      onSuccess(
        `Received ${quantityReceived} of ${transfer.productName} into ${departmentLabel(transfer.destinationDepartment)}.`
      );
    } catch {
      onError('Network error while confirming.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="mb-4 overflow-hidden rounded-2xl border border-emerald-900/50 bg-slate-950/80">
      <div className="flex items-center gap-2 border-b border-slate-800 px-4 py-3">
        <Inbox className="h-4 w-4 text-emerald-400" />
        <h2 className="text-sm font-black text-white">Incoming from production</h2>
      </div>
      <ul className="divide-y divide-slate-800">
        {rows.map((transfer) => (
          <li key={transfer.id} className="flex flex-wrap items-center gap-2 px-4 py-3 text-sm">
            <div className="min-w-0 flex-1">
              <p className="truncate font-semibold text-slate-100">{transfer.productName}</p>
              <p className="text-xs text-slate-400">
                {transfer.quantitySent} units → {departmentLabel(transfer.destinationDepartment)}
              </p>
            </div>
            <button
              type="button"
              disabled={busyId === transfer.id}
              className="min-h-11 rounded-lg bg-emerald-700 px-3 text-xs font-bold text-white disabled:opacity-40"
              onClick={() => void confirm(transfer, transfer.quantitySent)}
            >
              Confirm all
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function patchLevelsWithIncoming(
  levels: StockLevel[],
  level: StockLevel
): StockLevel[] {
  return applyStockLevelPatch(levels, level);
}