'use client';

import { formatCadDigits } from '@/lib/utils/money';

function Pulse() {
  return <span className="inline-block h-6 w-16 animate-pulse rounded bg-slate-800" aria-hidden />;
}

export function MarginHeadlineCard({
  marginPct,
  marginSales,
  pending = false,
}: {
  marginPct: number | null;
  marginSales: number | null;
  pending?: boolean;
}) {
  const salesLabel =
    marginSales != null && marginSales > 0
      ? `On ${formatCadDigits(marginSales, 0)} sales`
      : 'Realized sales with lot cost';

  return (
    <div className="p-4" aria-label={`Margin headline. ${pending ? 'Updating' : marginPct != null ? `${marginPct}%` : 'Not shown'}.`}>
      <p className="text-[13px] font-bold text-slate-300">Margin</p>
      <p className="pt-0.5 text-xs font-semibold text-slate-500">{pending ? 'Updating…' : salesLabel}</p>
      <p className="mt-3 font-mono text-2xl font-black tracking-tight text-emerald-300">
        {pending ? <Pulse /> : marginPct == null ? '—' : `${marginPct.toFixed(1)}%`}
      </p>
    </div>
  );
}