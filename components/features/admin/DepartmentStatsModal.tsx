'use client';

import { useId } from 'react';
import { X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { ModalBody, ModalFooter, ModalHeader, ModalShell } from '@/components/ui/layout';
import type { DepartmentModalModel } from '@/lib/domains/stats/adminStatsDepartmentList';

export function DepartmentStatsHeader({
  model,
  titleId,
  onClose,
}: {
  model: DepartmentModalModel;
  titleId: string;
  onClose: () => void;
}) {
  return (
  <>
    <p className="text-xs font-bold uppercase tracking-wider text-emerald-400/90">{model.eyebrow}</p>
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0 flex-1">
        <h2 id={titleId} className="truncate text-lg font-black text-white">
          {model.title}
        </h2>
        <p className="mt-0.5 text-xs text-slate-400">{model.subtitle}</p>
      </div>
      <button
        type="button"
        aria-label="Close"
        onClick={onClose}
        className="min-h-11 min-w-11 shrink-0 rounded-xl p-2 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
      >
        <X className="h-5 w-5" aria-hidden />
      </button>
    </div>
  </>
  );
}

function metricPair(usd: string, pct: string) {
  return (
    <span className="font-mono text-sm font-bold tabular-nums text-slate-100">
      {usd} · {pct}
    </span>
  );
}

export function DepartmentStatsDetail({ model }: { model: DepartmentModalModel }) {
  return (
    <>
      <div className="grid grid-cols-2 gap-3">
        <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3">
          <p className="text-xs font-bold uppercase tracking-wider text-slate-500">SALES</p>
          <p className="text-2xl font-black text-slate-50">{model.salesUsd}</p>
          <p className="text-xs font-semibold text-slate-400">{model.salesSub}</p>
        </div>
        <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3">
          <p className="text-xs font-bold uppercase tracking-wider text-slate-500">GROSS MARGIN</p>
          <p className="text-2xl font-black text-slate-50">{model.marginPct}</p>
          <p className="text-xs font-semibold text-slate-400">{model.marginSub}</p>
        </div>
      </div>
      <div className="mt-4 space-y-2">
        <div className="flex items-center justify-between gap-2 text-sm">
          <span className="font-semibold text-slate-200">Known waste (total)</span>
          {metricPair(model.knownWaste.usd, model.knownWaste.pct)}
        </div>
        <div className="flex items-center justify-between gap-2 pl-4 text-sm">
          <span className="text-slate-400">↳ Product discard</span>
          {metricPair(model.discard.usd, model.discard.pct)}
        </div>
        <div className="flex items-center justify-between gap-2 pl-4 text-sm">
          <span className="text-slate-400">↳ Scrap buckets</span>
          {metricPair(model.scrap.usd, model.scrap.pct)}
        </div>
      </div>
      <div className="mt-4 rounded-xl border border-emerald-500/40 bg-emerald-950/40 p-3">
        <p className="text-xs font-bold uppercase tracking-wider text-emerald-200/80">After-waste profit</p>
        <p className="text-2xl font-black text-emerald-200">{model.afterWaste.usd}</p>
        <p className="text-sm font-black text-emerald-200/90">{model.afterWaste.pct}</p>
      </div>
      <p className="mt-3 text-xs text-slate-500">
        Discard and scrap at cost. Percentages are of department sales.
      </p>
    </>
  );
}

export function DepartmentStatsModal({
  model,
  onClose,
}: {
  model: DepartmentModalModel;
  onClose: () => void;
}) {
  const titleId = useId();
  return (
    <ModalShell open onClose={onClose} labelledBy={titleId} width="sm" zIndexClass="z-[200]">
      <ModalHeader>
        <DepartmentStatsHeader model={model} titleId={titleId} onClose={onClose} />
      </ModalHeader>
      <ModalBody>
        <DepartmentStatsDetail model={model} />
      </ModalBody>
      <ModalFooter>
        <Button variant="secondary" className="w-full" onClick={onClose}>Close</Button>
      </ModalFooter>
    </ModalShell>
  );
}