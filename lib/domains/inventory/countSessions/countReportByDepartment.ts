import type { CountReviewLine } from '@/lib/domains/inventory/countSessions/countVariance';
import type { CountReportSummary } from '@/lib/domains/inventory/countSessions/countReportSummary';
import { countReportDateLabel, countReportDateTimeLabel } from '@/lib/domains/inventory/countSessions/countReportText';
import { formatCurrency } from '@/lib/domains/receiving/yieldPricing';
import { escapeHtml } from '@/lib/security/escapeHtml';

const UNCATEGORIZED_CODE = 'UNCATEGORIZED';
const UNCATEGORIZED_NAME = 'Uncategorized';

export type CountDepartmentSubtotal = {
  departmentCode: string;
  departmentName: string;
  departmentSortOrder: number;
  lines: CountReviewLine[];
  lineCount: number;
  comparableCount: number;
  uncomparableCount: number;
  recountCount: number;
  pendingCreditCount: number;
  countedValue: number;
  onHandValue: number;
  netVarianceUnits: number;
  lossDollars: number;
  gainDollars: number;
  netDollars: number;
};

export type CountDepartmentStoreTotal = {
  lineCount: number;
  comparableCount: number;
  uncomparableCount: number;
  recountCount: number;
  pendingCreditCount: number;
  countedValue: number;
  onHandValue: number;
  netVarianceUnits: number;
  lossDollars: number;
  gainDollars: number;
  netDollars: number;
};

export type CountDepartmentReport = {
  groups: CountDepartmentSubtotal[];
  storeTotal: CountDepartmentStoreTotal;
};

export type CountDepartmentEmailInput = {
  storeName: string | null;
  departmentLabel: string;
  status: string;
  countDate: string;
  submittedByName: string | null;
  submittedAt: string | null;
  approvedByName: string | null;
  approvedAt: string | null;
  summary: CountReportSummary;
  departmentReport: CountDepartmentReport;
};

function roundMoney(value: number): number {
  return Math.round(value * 100) / 100;
}

function roundUnits(value: number): number {
  return Number(value.toFixed(4));
}

function isComparable(line: CountReviewLine): boolean {
  return (
    !line.pendingVendorCredit &&
    line.varianceDollars != null &&
    line.expectedQtyAtCount != null
  );
}

function normalizeDepartment(line: CountReviewLine): {
  code: string;
  name: string;
  sortOrder: number;
} {
  const raw = line.departmentCode?.trim() ?? '';
  if (!raw || raw.toUpperCase() === UNCATEGORIZED_CODE) {
    return {
      code: UNCATEGORIZED_CODE,
      name: UNCATEGORIZED_NAME,
      sortOrder: line.departmentSortOrder ?? 9999,
    };
  }
  return {
    code: raw,
    name: line.departmentName?.trim() || raw,
    sortOrder: line.departmentSortOrder ?? 9999,
  };
}

function summarizeDepartmentLines(
  departmentCode: string,
  departmentName: string,
  departmentSortOrder: number,
  lines: CountReviewLine[]
): CountDepartmentSubtotal {
  let lossDollars = 0;
  let gainDollars = 0;
  let countedValue = 0;
  let onHandValue = 0;
  let netVarianceUnits = 0;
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
      netVarianceUnits += line.varianceUnits ?? 0;
    } else {
      uncomparableCount += 1;
    }
  }

  return {
    departmentCode,
    departmentName,
    departmentSortOrder,
    lines,
    lineCount: lines.length,
    comparableCount,
    uncomparableCount,
    recountCount,
    pendingCreditCount,
    countedValue: roundMoney(countedValue),
    onHandValue: roundMoney(onHandValue),
    netVarianceUnits: roundUnits(netVarianceUnits),
    lossDollars: roundMoney(lossDollars),
    gainDollars: roundMoney(gainDollars),
    netDollars: roundMoney(lossDollars + gainDollars),
  };
}

function sumStoreTotal(groups: CountDepartmentSubtotal[]): CountDepartmentStoreTotal {
  let lineCount = 0;
  let comparableCount = 0;
  let uncomparableCount = 0;
  let recountCount = 0;
  let pendingCreditCount = 0;
  let countedValue = 0;
  let onHandValue = 0;
  let netVarianceUnits = 0;
  let lossDollars = 0;
  let gainDollars = 0;
  let netDollars = 0;

  for (const group of groups) {
    lineCount += group.lineCount;
    comparableCount += group.comparableCount;
    uncomparableCount += group.uncomparableCount;
    recountCount += group.recountCount;
    pendingCreditCount += group.pendingCreditCount;
    countedValue += group.countedValue;
    onHandValue += group.onHandValue;
    netVarianceUnits += group.netVarianceUnits;
    lossDollars += group.lossDollars;
    gainDollars += group.gainDollars;
    netDollars += group.netDollars;
  }

  return {
    lineCount,
    comparableCount,
    uncomparableCount,
    recountCount,
    pendingCreditCount,
    countedValue: roundMoney(countedValue),
    onHandValue: roundMoney(onHandValue),
    netVarianceUnits: roundUnits(netVarianceUnits),
    lossDollars: roundMoney(lossDollars),
    gainDollars: roundMoney(gainDollars),
    netDollars: roundMoney(netDollars),
  };
}

export function groupCountReviewByDepartment(lines: CountReviewLine[]): CountDepartmentReport {
  const grouped = new Map<
    string,
    { name: string; sortOrder: number; lines: CountReviewLine[] }
  >();

  for (const line of lines) {
    const department = normalizeDepartment(line);
    const existing = grouped.get(department.code);
    if (existing) {
      existing.lines.push(line);
      if (department.sortOrder < existing.sortOrder) existing.sortOrder = department.sortOrder;
      if (!existing.name && department.name) existing.name = department.name;
    } else {
      grouped.set(department.code, {
        name: department.name,
        sortOrder: department.sortOrder,
        lines: [line],
      });
    }
  }

  const groups = [...grouped.entries()]
    .map(([code, value]) =>
      summarizeDepartmentLines(code, value.name, value.sortOrder, value.lines)
    )
    .sort((left, right) => {
      const leftUncat = left.departmentCode === UNCATEGORIZED_CODE;
      const rightUncat = right.departmentCode === UNCATEGORIZED_CODE;
      if (leftUncat !== rightUncat) return leftUncat ? 1 : -1;
      if (left.departmentSortOrder !== right.departmentSortOrder) {
        return left.departmentSortOrder - right.departmentSortOrder;
      }
      return left.departmentName.localeCompare(right.departmentName);
    });

  return { groups, storeTotal: sumStoreTotal(groups) };
}

function signedMoney(value: number): string {
  if (value > 0) return `+${formatCurrency(value)}`;
  return formatCurrency(value);
}

function summaryLine(summary: CountReportSummary): string {
  const loss =
    summary.lossDollars === 0
      ? formatCurrency(0)
      : formatCurrency(-Math.abs(summary.lossDollars));
  const gain =
    summary.gainDollars > 0
      ? `+${formatCurrency(summary.gainDollars)}`
      : formatCurrency(summary.gainDollars);
  return `Loss: ${loss} | Gain: ${gain} | Net: ${signedMoney(summary.netDollars)}`;
}

function moneyCell(value: number): string {
  return formatCurrency(value);
}

export function formatDepartmentSummaryEmailBody(
  input: CountDepartmentEmailInput
): { text: string; html: string } {
  const storeName = input.storeName?.trim() || 'FreshLoop';
  const scope = input.departmentLabel.trim() || 'Full store';
  const submittedWhen = countReportDateTimeLabel(input.submittedAt);
  const approvedWhen = countReportDateTimeLabel(input.approvedAt);
  const submittedBy = input.submittedByName?.trim() || '';
  const approvedBy = input.approvedByName?.trim() || '';
  const lossGainNet = summaryLine(input.summary);
  const includeStoreTotal = input.departmentReport.groups.length >= 2;
  const exclusionNote =
    input.summary.uncomparableCount > 0
      ? `${input.summary.uncomparableCount} line(s) excluded from $ (${input.summary.pendingCreditCount} pending credit, ${Math.max(0, input.summary.uncomparableCount - input.summary.pendingCreditCount)} no expected qty).`
      : '';

  const headerLines = [
    storeName,
    'Physical Count Report',
    scope,
    `Status: ${input.status}`,
    `Count date: ${input.countDate || countReportDateLabel(new Date().toISOString())}`,
  ];
  if (submittedBy || submittedWhen) {
    headerLines.push(
      `Submitted by: ${submittedBy || '—'}${submittedWhen ? ` (${submittedWhen})` : ''}`
    );
  }
  if (approvedBy || approvedWhen) {
    headerLines.push(
      `Approved by: ${approvedBy || '—'}${approvedWhen ? ` (${approvedWhen})` : ''}`
    );
  }
  headerLines.push('', lossGainNet);
  if (exclusionNote) headerLines.push(exclusionNote);
  headerLines.push('');

  const tableHeader =
    'Department | Items | On hand $ | Counted $ | Loss $ | Gain $ | Net variance $';
  const textRows = input.departmentReport.groups.map(
    (group) =>
      `${group.departmentName} | ${group.lineCount} | ${moneyCell(group.onHandValue)} | ${moneyCell(group.countedValue)} | ${moneyCell(group.lossDollars)} | ${moneyCell(group.gainDollars)} | ${signedMoney(group.netDollars)}`
  );
  if (includeStoreTotal) {
    const total = input.departmentReport.storeTotal;
    textRows.push(
      `Store total | ${total.lineCount} | ${moneyCell(total.onHandValue)} | ${moneyCell(total.countedValue)} | ${moneyCell(total.lossDollars)} | ${moneyCell(total.gainDollars)} | ${signedMoney(total.netDollars)}`
    );
  }

  const text = [
    ...headerLines,
    tableHeader,
    ...textRows,
    '',
    'The full line-by-line PDF report is attached.',
  ].join('\n');

  const htmlRows = input.departmentReport.groups
    .map(
      (group) =>
        `<tr><td>${escapeHtml(group.departmentName)}</td><td>${group.lineCount}</td><td>${escapeHtml(moneyCell(group.onHandValue))}</td><td>${escapeHtml(moneyCell(group.countedValue))}</td><td>${escapeHtml(moneyCell(group.lossDollars))}</td><td>${escapeHtml(moneyCell(group.gainDollars))}</td><td>${escapeHtml(signedMoney(group.netDollars))}</td></tr>`
    )
    .join('');
  const htmlTotal = includeStoreTotal
    ? `<tr><td><strong>Store total</strong></td><td>${input.departmentReport.storeTotal.lineCount}</td><td>${escapeHtml(moneyCell(input.departmentReport.storeTotal.onHandValue))}</td><td>${escapeHtml(moneyCell(input.departmentReport.storeTotal.countedValue))}</td><td>${escapeHtml(moneyCell(input.departmentReport.storeTotal.lossDollars))}</td><td>${escapeHtml(moneyCell(input.departmentReport.storeTotal.gainDollars))}</td><td>${escapeHtml(signedMoney(input.departmentReport.storeTotal.netDollars))}</td></tr>`
    : '';

  const html = [
    `<p><strong>${escapeHtml(storeName)}</strong></p>`,
    `<p>Physical Count Report</p>`,
    `<p>${escapeHtml(scope)}</p>`,
    `<p>Status: ${escapeHtml(input.status)}</p>`,
    `<p>Count date: ${escapeHtml(input.countDate)}</p>`,
    submittedBy || submittedWhen
      ? `<p>Submitted by: ${escapeHtml(submittedBy || '—')}${submittedWhen ? ` (${escapeHtml(submittedWhen)})` : ''}</p>`
      : '',
    approvedBy || approvedWhen
      ? `<p>Approved by: ${escapeHtml(approvedBy || '—')}${approvedWhen ? ` (${escapeHtml(approvedWhen)})` : ''}</p>`
      : '',
    `<p>${escapeHtml(lossGainNet)}</p>`,
    exclusionNote ? `<p>${escapeHtml(exclusionNote)}</p>` : '',
    `<table border="1" cellpadding="4" cellspacing="0">`,
    `<thead><tr><th>Department</th><th>Items</th><th>On hand $</th><th>Counted $</th><th>Loss $</th><th>Gain $</th><th>Net variance $</th></tr></thead>`,
    `<tbody>${htmlRows}${htmlTotal}</tbody>`,
    `</table>`,
    `<p>The full line-by-line PDF report is attached.</p>`,
  ]
    .filter(Boolean)
    .join('');

  return { text, html };
}
