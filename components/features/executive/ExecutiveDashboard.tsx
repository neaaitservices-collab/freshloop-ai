import Link from 'next/link';
import { HowCalculated } from '@/components/features/executive/HowCalculated';
import { MonthlyCostEditor } from '@/components/features/executive/MonthlyCostEditor';
import { WasteTrendChart } from '@/components/features/executive/WasteTrendChart';
import type { RoiPeriodPreset } from '@/lib/domains/executive/roiPeriod';
import type { RoiView } from '@/lib/domains/executive/roiView';

const PERIODS: Array<{ id: RoiPeriodPreset; label: string }> = [
  { id: '30d', label: '30 days' },
  { id: '90d', label: '90 days' },
  { id: 'mtd', label: 'Month to date' },
];

export function ExecutiveDashboard({
  report,
  canEditMonthlyCost,
}: {
  report: RoiView;
  canEditMonthlyCost: boolean;
}) {
  return (
    <div className="space-y-4">
      <nav aria-label="ROI period" className="grid grid-cols-1 gap-2 min-[380px]:grid-cols-3">
        {PERIODS.map((period) => {
          const selected = report.preset === period.id;
          return (
            <Link
              key={period.id}
              href={`/admin/executive?period=${period.id}`}
              prefetch={false}
              aria-current={selected ? 'page' : undefined}
              className={
                selected
                  ? 'inline-flex min-h-11 items-center justify-center rounded-xl bg-emerald-400 px-3 text-center text-sm font-black text-slate-950'
                  : 'inline-flex min-h-11 items-center justify-center rounded-xl border border-slate-700 bg-slate-950 px-3 text-center text-sm font-bold text-slate-200'
              }
            >
              {period.label}
            </Link>
          );
        })}
      </nav>
      <p className="text-[12px] leading-snug text-slate-400">
        {report.periodLabel} compared with {report.priorLabel}.
      </p>

      <section className="grid grid-cols-1 gap-2 sm:grid-cols-2" aria-label="Owner ROI">
        {report.cards.map((card) => (
          <article key={card.id} className="rounded-2xl border border-slate-800/80 bg-slate-900/50 p-4">
            <h2 className="text-[10px] font-bold uppercase tracking-wider text-slate-500">{card.label}</h2>
            <p className="mt-2 font-mono text-2xl font-black tracking-tight text-slate-100">{card.value}</p>
            <p className="mt-1 text-[11px] leading-snug text-slate-400">{card.detail}</p>
            <HowCalculated label={card.label} text={card.tooltip} />
            {card.id === 'payback' && canEditMonthlyCost ? (
              <MonthlyCostEditor cost={report.monthlyCost} />
            ) : null}
          </article>
        ))}
      </section>

      {report.trend.ok ? (
        <WasteTrendChart points={report.trend.points} tooltip={report.trend.tooltip} />
      ) : (
        <section className="rounded-2xl border border-slate-800/80 bg-slate-900/50 p-4" aria-label="Waste trend">
          <h2 className="text-sm font-black text-slate-100">Waste dollars by day</h2>
          <p className="mt-2 text-sm text-slate-300">{report.trend.reason}</p>
        </section>
      )}

      <section className="rounded-2xl border border-slate-800/80 bg-slate-900/50 p-4" aria-label="Waste by department">
        <h2 className="text-sm font-black text-slate-100">Waste by department</h2>
        {report.departments.ok ? (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[16rem] text-left text-sm">
              <thead>
                <tr className="text-[10px] uppercase tracking-wider text-slate-500">
                  <th className="py-2 pr-3 font-bold">Department</th>
                  <th className="py-2 font-bold">Waste</th>
                </tr>
              </thead>
              <tbody>
                {report.departments.rows.map((row) => (
                  <tr key={row.id} className="border-t border-slate-800">
                    <td className="py-3 pr-3 align-top font-semibold text-slate-100">{row.label}</td>
                    <td className="py-3 align-top">
                      <span className="font-mono text-slate-100">{row.value}</span>
                      <HowCalculated label={`${row.label} waste`} text={row.tooltip} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="mt-2 text-sm text-slate-300">{report.departments.reason}</p>
        )}
      </section>
    </div>
  );
}

export function ExecutiveDashboardSkeleton() {
  return (
    <div className="space-y-4" aria-busy="true">
      <div className="grid grid-cols-1 gap-2 min-[380px]:grid-cols-3">
        {Array.from({ length: 3 }, (_, index) => (
          <div key={index} className="h-11 animate-pulse rounded-xl bg-slate-900/80" />
        ))}
      </div>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {Array.from({ length: 4 }, (_, index) => (
          <div key={index} className="h-28 animate-pulse rounded-2xl bg-slate-900/80" />
        ))}
      </div>
      <div className="h-48 animate-pulse rounded-2xl bg-slate-900/80" />
    </div>
  );
}
