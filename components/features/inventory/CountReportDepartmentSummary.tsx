'use client';

import type { CountDepartmentReport } from '@/lib/domains/inventory/countSessions/countReportByDepartment';
import { formatCurrency } from '@/lib/domains/receiving/yieldPricing';

function signedMoney(value: number): string {
  if (value > 0) return `+${formatCurrency(value)}`;
  return formatCurrency(value);
}

export function CountReportDepartmentSummary({ report }: { report: CountDepartmentReport }) {
  if (report.groups.length < 2) return null;

  return (
    <div className="space-y-2 break-inside-avoid">
      <p className="text-[11px] text-slate-500 print:text-slate-700">
        Subtotals and store total reflect all lines (unfiltered).
      </p>
      <div className="overflow-x-auto print:overflow-visible">
        <table className="w-full min-w-[36rem] text-left text-[11px] print:min-w-0 print:text-[10px] print:text-black">
          <thead>
            <tr className="border-b border-slate-800 text-slate-500 print:border-slate-400">
              <th className="px-2 py-2 font-bold uppercase tracking-wide print:px-1.5 print:py-1">Department</th>
              <th className="px-2 py-2 text-right font-bold uppercase tracking-wide print:px-1.5 print:py-1">Items</th>
              <th className="px-2 py-2 text-right font-bold uppercase tracking-wide print:px-1.5 print:py-1">On hand $</th>
              <th className="px-2 py-2 text-right font-bold uppercase tracking-wide print:px-1.5 print:py-1">Counted $</th>
              <th className="px-2 py-2 text-right font-bold uppercase tracking-wide print:px-1.5 print:py-1">Loss $</th>
              <th className="px-2 py-2 text-right font-bold uppercase tracking-wide print:px-1.5 print:py-1">Gain $</th>
              <th className="px-2 py-2 text-right font-bold uppercase tracking-wide print:px-1.5 print:py-1">Net $</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800 print:divide-slate-300">
            {report.groups.map((group) => (
              <tr key={group.departmentCode} className="break-inside-avoid">
                <td className="px-2 py-2 font-semibold text-white print:px-1.5 print:py-1 print:text-black">
                  {group.departmentName}
                </td>
                <td className="px-2 py-2 text-right font-mono tabular-nums text-slate-200 print:px-1.5 print:py-1 print:text-black">
                  {group.lineCount}
                </td>
                <td className="px-2 py-2 text-right font-mono tabular-nums text-slate-200 print:px-1.5 print:py-1 print:text-black">
                  {formatCurrency(group.onHandValue)}
                </td>
                <td className="px-2 py-2 text-right font-mono tabular-nums text-slate-200 print:px-1.5 print:py-1 print:text-black">
                  {formatCurrency(group.countedValue)}
                </td>
                <td className="px-2 py-2 text-right font-mono tabular-nums text-slate-200 print:px-1.5 print:py-1 print:text-black">
                  {formatCurrency(group.lossDollars)}
                </td>
                <td className="px-2 py-2 text-right font-mono tabular-nums text-slate-200 print:px-1.5 print:py-1 print:text-black">
                  {formatCurrency(group.gainDollars)}
                </td>
                <td className="px-2 py-2 text-right font-mono tabular-nums text-slate-200 print:px-1.5 print:py-1 print:text-black">
                  {signedMoney(group.netDollars)}
                </td>
              </tr>
            ))}
            <tr className="break-inside-avoid border-t border-slate-700 font-semibold text-slate-100 print:border-slate-400 print:bg-white print:text-black">
              <td className="px-2 py-2 print:px-1.5 print:py-1">Store total</td>
              <td className="px-2 py-2 text-right font-mono tabular-nums print:px-1.5 print:py-1">
                {report.storeTotal.lineCount}
              </td>
              <td className="px-2 py-2 text-right font-mono tabular-nums print:px-1.5 print:py-1">
                {formatCurrency(report.storeTotal.onHandValue)}
              </td>
              <td className="px-2 py-2 text-right font-mono tabular-nums print:px-1.5 print:py-1">
                {formatCurrency(report.storeTotal.countedValue)}
              </td>
              <td className="px-2 py-2 text-right font-mono tabular-nums print:px-1.5 print:py-1">
                {formatCurrency(report.storeTotal.lossDollars)}
              </td>
              <td className="px-2 py-2 text-right font-mono tabular-nums print:px-1.5 print:py-1">
                {formatCurrency(report.storeTotal.gainDollars)}
              </td>
              <td className="px-2 py-2 text-right font-mono tabular-nums print:px-1.5 print:py-1">
                {signedMoney(report.storeTotal.netDollars)}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}
