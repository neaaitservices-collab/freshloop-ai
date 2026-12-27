'use client';

import { useRef, useState } from 'react';
import { ArrowRightLeft, Loader2, Minus, Plus, Trash2 } from 'lucide-react';
import {
  clampTransferQty,
  maxTransferQty,
  parseTransferQty,
  positiveTransferQty,
  transferStepForUnit,
  type PerformInventoryMove,
} from '@/components/features/inventory/SubInventoryTransferBar';
import {
  executeInventoryMove,
  stockLevelToTransferRow,
  transferSuccessMessage,
} from '@/lib/domains/inventory/inventoryMoveClient';
import { createClientMutationId } from '@/lib/offline/queue';
import type { StockLevel } from '@/lib/domains/inventory/stock';
import { stockUnitLabel } from '@/lib/domains/receiving/yieldPricing';
import { cn } from '@/lib/utils/cn';

export function ShortDatedQueueActions({
  row,
  staffId,
  performMove,
  busy = false,
  onBusyChange,
  onSuccess,
  onError,
}: {
  row: StockLevel;
  staffId?: string;
  performMove?: PerformInventoryMove;
  busy?: boolean;
  onBusyChange?: (busy: boolean) => void;
  onSuccess: (message: string, level: StockLevel) => void;
  onError: (message: string) => void;
}) {
  const step = transferStepForUnit(row.unitType);
  const max = row.onHand;
  const unit = stockUnitLabel(row.unitType);
  const [qtyText, setQtyText] = useState('1');
  const qtyRef = useRef(1);
  const runInFlight = useRef(false);
  const transferRow = stockLevelToTransferRow(row);

  const syncQty = (raw: string) => {
    setQtyText(raw);
    const parsed = parseTransferQty(raw, max, step);
    qtyRef.current = parsed ?? 0;
  };

  const bump = (delta: number) => {
    const current = qtyRef.current > 0 ? qtyRef.current : step;
    const next = clampTransferQty(current + delta, max, step);
    qtyRef.current = next;
    setQtyText(next > 0 ? String(next) : '');
  };

  const setAll = () => {
    const next = clampTransferQty(max, max, step);
    qtyRef.current = next;
    setQtyText(next > 0 ? String(next) : '');
  };

  const canAct = row.onHand > 0 && !busy && !runInFlight.current;

  const run = async (action: 'rescue' | 'waste') => {
    const quantity = positiveTransferQty(qtyRef.current) ?? positiveTransferQty(parseTransferQty(qtyText, max, step) ?? 0);
    if (!quantity || quantity > max) {
      onError(max > 0 ? `Enter a quantity up to ${max}.` : 'Nothing on hand to move.');
      return;
    }
    if (runInFlight.current || busy) return;
    runInFlight.current = true;
    onBusyChange?.(true);
    try {
      if (performMove) {
        const outcome = await performMove({
          productId: row.productId,
          action,
          quantity,
          staffId,
          clientMutationId: createClientMutationId(),
          row: transferRow,
        });
        if (outcome.success) onSuccess(outcome.message, outcome.level);
        else onError(outcome.error);
        return;
      }
      const result = await executeInventoryMove({
        productId: row.productId,
        action,
        quantity,
        staffId,
        clientMutationId: createClientMutationId(),
      });
      if (!result.success || !result.level) {
        onError(result.error ?? 'Move failed.');
        return;
      }
      onSuccess(
        transferSuccessMessage(action, transferRow, result.level, result.units),
        result.level
      );
    } finally {
      runInFlight.current = false;
      onBusyChange?.(false);
    }
  };

  const btn =
    'inline-flex min-h-11 flex-1 items-center justify-center gap-1 rounded-lg px-2 text-xs font-black disabled:cursor-not-allowed disabled:opacity-50';

  return (
    <div className="border-t border-slate-800/80 px-3 py-2">
      <div className="flex flex-wrap items-center gap-2">
        <MotionQtyControls
          qtyText={qtyText}
          step={step}
          max={max}
          unit={unit}
          disabled={!canAct}
          onChange={syncQty}
          onBump={bump}
          onAll={setAll}
        />
        <button
          type="button"
          disabled={!canAct}
          onClick={() => void run('rescue')}
          className={cn(btn, 'bg-emerald-900/50 text-emerald-100')}
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <ArrowRightLeft className="h-4 w-4" aria-hidden />}
          Send to production
        </button>
        <button
          type="button"
          disabled={!canAct}
          onClick={() => void run('waste')}
          className={cn(btn, 'bg-rose-950/60 text-rose-100')}
        >
          <Trash2 className="h-4 w-4" aria-hidden />
          Record waste
        </button>
      </div>
    </div>
  );
}

function MotionQtyControls({
  qtyText,
  step,
  max,
  unit,
  disabled,
  onChange,
  onBump,
  onAll,
}: {
  qtyText: string;
  step: number;
  max: number;
  unit: string;
  disabled: boolean;
  onChange: (raw: string) => void;
  onBump: (delta: number) => void;
  onAll: () => void;
}) {
  return (
    <div className="flex min-w-0 items-center gap-1">
      <button
        type="button"
        aria-label="Decrease quantity"
        disabled={disabled}
        onClick={() => onBump(-step)}
        className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg border border-slate-700 bg-slate-950 text-slate-200 disabled:opacity-50"
      >
        <Minus className="h-4 w-4" />
      </button>
      <input
        aria-label="Quantity"
        inputMode="decimal"
        disabled={disabled}
        value={qtyText}
        max={maxTransferQty(max)}
        onChange={(e) => onChange(e.target.value)}
        className="min-h-11 w-14 rounded-lg border border-slate-700 bg-slate-950 px-2 text-center font-mono text-xs font-bold text-slate-100"
      />
      <button
        type="button"
        aria-label="Increase quantity"
        disabled={disabled}
        onClick={() => onBump(step)}
        className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg border border-slate-700 bg-slate-950 text-slate-200 disabled:opacity-50"
      >
        <Plus className="h-4 w-4" />
      </button>
      <button
        type="button"
        disabled={disabled || !(max > 0)}
        onClick={onAll}
        className="inline-flex min-h-11 items-center rounded-lg border border-slate-700 bg-slate-950 px-2 text-xs font-bold text-slate-300 disabled:opacity-50"
      >
        All {unit}
      </button>
    </div>
  );
}