'use client';

import React, { useCallback, useId, useState } from 'react';
import { Calendar } from 'lucide-react';
import { ModalShell } from '@/components/ui/layout/ModalShell';
import {
  EXPIRY_TIME_CAPTION,
  EXPIRY_WEEKDAYS,
  expiryMonthModel,
  formatExpiryDisplay,
  isSelectableExpiryDay,
  shiftExpiryMonth,
} from '@/lib/domains/inventory/expirationDatePicker';
import { isValidYmd, torontoToday } from '@/lib/domains/stats/storeTime';
import { cn } from '@/lib/utils/cn';

export function ExpirationDateField({
  value,
  minYmd,
  onChange,
  disabled = false,
  overdue = false,
  placeholder = 'Set expiration date',
  zIndexClass = 'z-[130]',
}: {
  value: string;
  minYmd: string;
  onChange: (ymd: string | null) => void;
  disabled?: boolean;
  overdue?: boolean;
  placeholder?: string;
  zIndexClass?: string;
}) {
  const titleId = useId();
  const [open, setOpen] = useState(false);
  const [month, setMonth] = useState(() => (isValidYmd(minYmd) ? minYmd : torontoToday()));
  const label = 'Expiration date';
  const display = formatExpiryDisplay(value);
  const unset = !display;
  const model = expiryMonthModel(month, minYmd);

  const close = useCallback(() => setOpen(false), []);

  const openSheet = () => {
    if (disabled) return;
    const today = torontoToday();
    const anchor = isSelectableExpiryDay(value, minYmd)
      ? value
      : isSelectableExpiryDay(today, minYmd)
        ? today
        : minYmd;
    setMonth(isValidYmd(anchor) ? anchor : today);
    setOpen(true);
  };

  const choose = (ymd: string) => {
    if (!isSelectableExpiryDay(ymd, minYmd)) return;
    onChange(ymd);
    setOpen(false);
  };

  return (
    <div>
      <p className="text-xs font-bold text-slate-300">{label}</p>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={unset ? `${label}. ${placeholder}` : `${label}. ${display}`}
        disabled={disabled}
        onClick={openSheet}
        className={cn(
          'mt-1.5 flex min-h-11 w-full items-center justify-between rounded-xl border bg-slate-950 px-3.5 py-3 text-left text-[15px] font-bold',
          unset ? 'text-slate-500' : 'text-slate-50',
          open ? 'border-emerald-400' : overdue ? 'border-amber-400/80' : 'border-slate-700',
          disabled && 'cursor-not-allowed opacity-60'
        )}
      >
        <span>{unset ? placeholder : display}</span>
        <Calendar className="ml-2 h-4 w-4 shrink-0 text-slate-400" aria-hidden />
      </button>
      <ModalShell
        open={open}
        onClose={close}
        labelledBy={titleId}
        zIndexClass={zIndexClass}
        width="sm"
        overlayClassName="bg-slate-950/60 p-0 backdrop-blur-[1px] sm:items-end sm:p-0"
        panelClassName="max-h-[min(92dvh,40rem)] max-w-md !rounded-b-none !rounded-t-[28px] border-slate-800 bg-slate-900 shadow-[0_-16px_40px_rgba(0,0,0,0.45)]"
      >
        <div className="min-h-0 overflow-y-auto px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-2">
          <div className="mx-auto mb-2.5 mt-1 h-1.5 w-11 rounded-full bg-slate-700" />
          <h2 id={titleId} className="mb-3 text-center text-base font-extrabold text-slate-50">
            {label}
          </h2>
          <div className="mb-2.5 flex items-center justify-between">
            <button
              type="button"
              aria-label="Previous month"
              className="flex h-11 w-11 items-center justify-center rounded-[10px] border border-slate-700 bg-slate-950 text-base font-bold text-slate-200"
              onClick={() => setMonth((current) => shiftExpiryMonth(current, -1))}
            >
              ‹
            </button>
            <h3 className="text-[15px] font-extrabold text-slate-50">{model.label}</h3>
            <button
              type="button"
              aria-label="Next month"
              className="flex h-11 w-11 items-center justify-center rounded-[10px] border border-slate-700 bg-slate-950 text-base font-bold text-slate-200"
              onClick={() => setMonth((current) => shiftExpiryMonth(current, 1))}
            >
              ›
            </button>
          </div>
          <div className="grid grid-cols-7" aria-hidden="true">
            {EXPIRY_WEEKDAYS.map((letter, index) => (
              <span key={`${letter}-${index}`} className="py-1 text-center text-[11px] font-bold text-slate-500">
                {letter}
              </span>
            ))}
          </div>
          <div className="grid grid-cols-7 gap-0.5">
            {model.cells.map((cell, index) =>
              cell.kind === 'empty' ? (
                <span key={`empty-${index}`} className="h-11" />
              ) : (
                <button
                  key={cell.ymd}
                  type="button"
                  disabled={cell.disabled}
                  aria-current={cell.isToday ? 'date' : undefined}
                  aria-pressed={!cell.disabled && cell.ymd === value.trim() ? true : undefined}
                  aria-label={
                    cell.disabled
                      ? `${formatExpiryDisplay(cell.ymd)}, unavailable`
                      : formatExpiryDisplay(cell.ymd)
                  }
                  className={cn(
                    'flex h-11 items-center justify-center rounded-[10px] text-[13px] font-bold',
                    cell.disabled ? 'cursor-not-allowed font-semibold text-slate-700/40' : 'text-slate-50',
                    !cell.disabled && cell.ymd === value.trim() && 'bg-emerald-400 text-slate-950',
                    cell.isToday &&
                      cell.ymd !== value.trim() &&
                      'bg-emerald-950 text-emerald-400 shadow-[inset_0_0_0_2px_#34d399]'
                  )}
                  onClick={() => choose(cell.ymd)}
                >
                  {cell.day}
                </button>
              )
            )}
          </div>
          {value.trim() ? (
            <button
              type="button"
              className="mt-3 min-h-11 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-[13px] font-bold text-slate-200"
              onClick={() => {
                onChange(null);
                setOpen(false);
              }}
            >
              Clear
            </button>
          ) : null}
          <p className="mt-2.5 text-center text-[11px] font-semibold text-slate-500">{EXPIRY_TIME_CAPTION}</p>
        </div>
      </ModalShell>
    </div>
  );
}
