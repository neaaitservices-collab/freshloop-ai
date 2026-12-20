import type { CountReviewLine } from '@/lib/domains/inventory/countSessions/countVariance';

export type CountReportFilter = 'all' | 'variances' | 'recount' | 'matched';

export type CountReportSummary = {
  lineCount: number;
  comparableCount: number;
  uncomparableCount: number;
  lossDollars: number;
  gainDollars: number;
  netDollars: number;
  countedValue: number;
  onHandValue: number;
  recountCount: number;
  pendingCreditCount: number;
};

function roundMoney(value: number): number {
  return Math.round(value * 100) / 100;
}

function isComparable(line: CountReviewLine): boolean {
  return line.varianceDollars != null && line.expectedQtyAtCount != null;
}

export function summarizeCountReview(lines: CountReviewLine[]): CountReportSummary {
  let lossDollars = 0;
  let gainDollars = 0;
  let countedValue = 0;
  let onHandValue = 0;
  let comparableCount = 0;
  let uncomparableCount = 0;
  let recountCount = 0;
  let pendingCreditCount = 0;

  for (const line of lines) {
    if (line.pendingVendorCredit) pendingCreditCount += 1;
    if (line.needsRecount) recountCount += 1;

    if (isComparable(line)) {
      comparableCount += 1;
      const variance = line.varianceDollars ?? 0;
      if (variance <= 0) lossDollars += variance;
      if (variance >= 0) gainDollars += variance;
      countedValue += line.countedQty * line.unitCostAtCount;
      onHandValue += (line.expectedQtyAtCount ?? 0) * line.unitCostAtCount;
    } else {
      uncomparableCount += 1;
    }
  }

  return {
    lineCount: lines.length,
    comparableCount,
    uncomparableCount,
    lossDollars: roundMoney(lossDollars),
    gainDollars: roundMoney(gainDollars),
    netDollars: roundMoney(lossDollars + gainDollars),
    countedValue: roundMoney(countedValue),
    onHandValue: roundMoney(onHandValue),
    recountCount,
    pendingCreditCount,
  };
}

export function filterCountReviewLines(
  lines: CountReviewLine[],
  filter: CountReportFilter
): CountReviewLine[] {
  if (filter === 'all') return lines;
  if (filter === 'variances') {
    return lines.filter((line) => line.varianceUnits != null && line.varianceUnits !== 0);
  }
  if (filter === 'recount') return lines.filter((line) => line.needsRecount);
  return lines.filter((line) => line.varianceUnits === 0);
}

export function countReportFilterCounts(lines: CountReviewLine[]): Record<CountReportFilter, number> {
  return {
    all: lines.length,
    variances: filterCountReviewLines(lines, 'variances').length,
    recount: filterCountReviewLines(lines, 'recount').length,
    matched: filterCountReviewLines(lines, 'matched').length,
  };
}