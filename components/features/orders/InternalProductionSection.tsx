'use client';

import React, { useState } from 'react';
import { Factory, RefreshCw } from 'lucide-react';
import { departmentLabel } from '@/lib/domains/inventory/inventoryCatalog';
import type {
  InternalProductionForecastResult,
  InternalProductionProductForecast,
} from '@/lib/domains/orders/internalProductionForecast';

export function InternalProductionSection({
  initialForecast,
}: {
  initialForecast: Pick<InternalProductionForecastResult, 'products' | 'ingredients'>;
}) {
  const [forecast, setForecast] = useState(initialForecast);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = async () => {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch('/api/orders/internal-production', { cache: 'no-store' });
      const json = (await response.json().catch(() => null)) as {
        success?: boolean;
        error?: string;
        forecast?: typeof initialForecast;
      } | null;
      if (!response.ok || !json?.success || !json.forecast) {
        setError(json?.error ?? 'Could not refresh internal production forecast.');
        return;
      }
      setForecast(json.forecast);
    } catch {
      setError('Network error while refreshing.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="mt-8 overflow-hidden rounded-2xl border border-slate-800 bg-slate-950/80">
      <div className="flex items-center gap-2 border-b border-slate-800 px-4 py-3">
        <Factory className="h-4 w-4 text-violet-400" />
        <h2 className="text-sm font-black text-white">Internal production</h2>
        <button
          type="button"
          onClick={() => void refresh()}
          disabled={busy}
          className="ml-auto inline-flex min-h-11 items-center gap-1 rounded-lg border border-slate-700 px-3 text-xs font-bold text-slate-200 disabled:opacity-40"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>
      {error ? <p className="px-4 py-2 text-xs text-rose-300">{error}</p> : null}
      <InternalProductionProductTable products={forecast.products} />
      {forecast.ingredients.length > 0 ? (
        <div className="border-t border-slate-800 px-4 py-3">
          <h3 className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-400">
            Ingredient needs (new production only)
          </h3>
          <ul className="space-y-1 text-xs text-slate-300">
            {forecast.ingredients.map((row) => (
              <li key={row.ingredientProductId} className="flex justify-between gap-2">
                <span className="truncate">{row.ingredientName}</span>
                <span className="font-mono tabular-nums text-slate-400">
                  {row.conversionFailed
                    ? 'Unit conversion failed — not added to supplier order'
                    : `+${row.addOnUnits.toFixed(2)} order add-on${row.usesProductionConsume ? ' (in prep forecast)' : ''}`}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

function InternalProductionProductTable({ products }: { products: InternalProductionProductForecast[] }) {
  if (products.length === 0) {
    return (
      <p className="px-4 py-4 text-xs text-slate-400">
        No manufactured SKU forecast this cycle.
      </p>
    );
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[640px] text-left text-xs text-slate-300">
        <thead className="bg-slate-900/80 text-[10px] uppercase tracking-wide text-slate-500">
          <tr>
            <th className="px-4 py-2">Product</th>
            <th className="px-4 py-2">Department</th>
            <th className="px-4 py-2">Floor</th>
            <th className="px-4 py-2">Pending</th>
            <th className="px-4 py-2">From production</th>
            <th className="px-4 py-2">New production</th>
          </tr>
        </thead>
        <tbody>
          {products.flatMap((product) =>
            product.departments.map((dept) => (
              <tr key={`${product.productId}-${dept.department}`} className="border-t border-slate-800">
                <td className="px-4 py-2 font-medium text-slate-100">{product.productName}</td>
                <td className="px-4 py-2">{departmentLabel(dept.department)}</td>
                <td className="px-4 py-2 font-mono tabular-nums">{dept.floorStockUnits}</td>
                <td className="px-4 py-2 font-mono tabular-nums">{dept.pendingSentUnits}</td>
                <td className="px-4 py-2 font-mono tabular-nums">{dept.sendFromStockUnits}</td>
                <td className="px-4 py-2 font-mono tabular-nums">{dept.newProductionUnits}</td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}