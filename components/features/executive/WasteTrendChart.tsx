import { HowCalculated } from '@/components/features/executive/HowCalculated';
import { formatCad } from '@/lib/utils/money';

export function WasteTrendChart({
  points,
  tooltip,
}: {
  points: Array<{ label: string; amount: number }>;
  tooltip: string;
}) {
  const max = Math.max(...points.map((point) => point.amount), 0);
  const width = Math.max(points.length, 1);
  return (
    <section className="rounded-2xl border border-slate-800/80 bg-slate-900/50 p-4" aria-label="Waste trend">
      <div className="flex items-start justify-between gap-2">
        <h2 className="text-sm font-black text-slate-100">Waste dollars by day</h2>
      </div>
      <HowCalculated label="this trend" text={tooltip} />
      <svg
        viewBox={`0 0 ${width} 40`}
        className="mt-3 h-36 w-full"
        role="img"
        aria-label="Daily waste dollars from the ledger"
      >
        {points.map((point, index) => {
          const height = max > 0 ? (point.amount / max) * 36 : 0;
          return (
            <rect
              key={`${point.label}-${index}`}
              x={index + 0.15}
              y={38 - height}
              width={0.7}
              height={Math.max(height, point.amount > 0 ? 0.6 : 0)}
              rx={0.15}
              fill="#34d399"
            >
              <title>{`${point.label}: ${formatCad(point.amount)}. ${tooltip}`}</title>
            </rect>
          );
        })}
      </svg>
      <div className="mt-1 flex justify-between text-[10px] text-slate-500">
        <span>{points[0]?.label ?? ''}</span>
        <span>{points[points.length - 1]?.label ?? ''}</span>
      </div>
    </section>
  );
}
