import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import { InventoryLedgerError } from '@/lib/domains/inventory/ledger';
import type { CountReportData } from '@/lib/domains/inventory/countSessions/countReportData';
import { countReportDateTimeLabel } from '@/lib/domains/inventory/countSessions/countReportText';
import type { CountReviewLine } from '@/lib/domains/inventory/countSessions/countVariance';
import { locationLabel } from '@/lib/domains/inventory/locationLabel';
import { formatCurrency, formatUnits } from '@/lib/domains/receiving/yieldPricing';

const PAGE_WIDTH = 612;
const PAGE_HEIGHT = 792;
const MARGIN = 36;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN * 2;
const FOOTER_Y = 22;
const LINE_HEIGHT = 12;
const ROW_HEIGHT = 14;

export const COUNT_REPORT_PDF_LINE_CAP = 500;
export const COUNT_REPORT_PDF_MAX_BYTES = 3 * 1024 * 1024;

type DrawCtx = {
  doc: PDFDocument;
  page: PDFPage;
  font: PDFFont;
  bold: PDFFont;
  y: number;
};

function pdfSafe(value: string): string {
  return value
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/\u0394/g, 'd')
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, '?');
}

function slugify(value: string): string {
  const slug = value
    .normalize('NFKD')
    .replace(/[^\w\s-]/g, '')
    .trim()
    .replace(/[\s_]+/g, '-')
    .replace(/-+/g, '-')
    .toLowerCase();
  return slug || 'store';
}

export function countReportPdfFilename(input: { scopeLabel: string; isoDate: string }): string {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(input.isoDate) ? input.isoDate : 'undated';
  return `physical-count-report-${slugify(input.scopeLabel)}-${date}.pdf`;
}

function signedUnits(value: number | null): string {
  if (value == null) return '-';
  if (value > 0) return `+${formatUnits(value)}`;
  return formatUnits(value);
}

function signedMoney(value: number | null): string {
  if (value == null) return '-';
  if (value > 0) return `+${formatCurrency(value)}`;
  return formatCurrency(value);
}

function onHandLabel(line: CountReviewLine): string {
  if (line.pendingVendorCredit) return 'pending credit';
  if (line.expectedQtyAtCount == null) return 'no expected qty';
  return formatUnits(line.expectedQtyAtCount);
}

function truncateToWidth(text: string, font: PDFFont, size: number, maxWidth: number): string {
  const safe = pdfSafe(text);
  if (font.widthOfTextAtSize(safe, size) <= maxWidth) return safe;
  const ellipsis = '...';
  let truncated = safe;
  while (truncated.length > 0 && font.widthOfTextAtSize(`${truncated}${ellipsis}`, size) > maxWidth) {
    truncated = truncated.slice(0, -1);
  }
  return `${truncated}${ellipsis}`;
}

function addPage(ctx: DrawCtx): void {
  ctx.page = ctx.doc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
  ctx.y = PAGE_HEIGHT - MARGIN;
}

function ensureSpace(ctx: DrawCtx, needed: number): boolean {
  if (ctx.y - needed >= MARGIN + 16) return false;
  addPage(ctx);
  return true;
}

function drawText(
  ctx: DrawCtx,
  text: string,
  x: number,
  y: number,
  options?: { bold?: boolean; size?: number; color?: ReturnType<typeof rgb> }
): void {
  const size = options?.size ?? 9;
  ctx.page.drawText(pdfSafe(text), {
    x,
    y,
    size,
    font: options?.bold ? ctx.bold : ctx.font,
    color: options?.color ?? rgb(0, 0, 0),
  });
}

function drawHeader(ctx: DrawCtx, data: CountReportData): void {
  const store = data.storeName?.trim() || 'FreshLoop';
  drawText(ctx, store, MARGIN, ctx.y, { bold: true, size: 14 });
  ctx.y -= 16;
  drawText(ctx, 'Physical Count Report', MARGIN, ctx.y, { bold: true, size: 12 });
  ctx.y -= 14;
  drawText(ctx, data.departmentLabel || 'Full store', MARGIN, ctx.y, { size: 10 });
  ctx.y -= 12;
  drawText(ctx, `Status: ${data.session.status}`, MARGIN, ctx.y, { size: 9 });
  ctx.y -= 12;
  drawText(ctx, `Count date: ${data.countDate}`, MARGIN, ctx.y, { size: 9 });
  ctx.y -= 12;
  if (data.submittedByName || data.session.submittedAt) {
    const when = countReportDateTimeLabel(data.session.submittedAt);
    drawText(
      ctx,
      `Submitted by: ${data.submittedByName ?? '-'}${when ? ` (${when})` : ''}`,
      MARGIN,
      ctx.y,
      { size: 9 }
    );
    ctx.y -= 12;
  }
  if (data.session.status === 'APPROVED' && (data.approvedByName || data.session.approvedAt)) {
    const when = countReportDateTimeLabel(data.session.approvedAt);
    drawText(
      ctx,
      `Approved by: ${data.approvedByName ?? '-'}${when ? ` (${when})` : ''}`,
      MARGIN,
      ctx.y,
      { size: 9 }
    );
    ctx.y -= 12;
  }
  drawText(
    ctx,
    `Generated: ${countReportDateTimeLabel(new Date().toISOString())}`,
    MARGIN,
    ctx.y,
    { size: 9 }
  );
  ctx.y -= 14;

  const loss =
    data.summary.lossDollars === 0
      ? formatCurrency(0)
      : formatCurrency(-Math.abs(data.summary.lossDollars));
  const gain =
    data.summary.gainDollars > 0
      ? `+${formatCurrency(data.summary.gainDollars)}`
      : formatCurrency(data.summary.gainDollars);
  const net =
    data.summary.netDollars > 0
      ? `+${formatCurrency(data.summary.netDollars)}`
      : formatCurrency(data.summary.netDollars);
  drawText(ctx, `Loss: ${loss} | Gain: ${gain} | Net variance: ${net}`, MARGIN, ctx.y, {
    bold: true,
    size: 9,
  });
  ctx.y -= 12;
  if (data.summary.uncomparableCount > 0) {
    drawText(
      ctx,
      `${data.summary.uncomparableCount} line(s) excluded from $ (${data.summary.pendingCreditCount} pending credit, ${Math.max(0, data.summary.uncomparableCount - data.summary.pendingCreditCount)} no expected qty).`,
      MARGIN,
      ctx.y,
      { size: 8 }
    );
    ctx.y -= 12;
  }
  ctx.y -= 6;
}

type Column = { key: string; label: string; width: number; align?: 'left' | 'right' };

function drawTableHeader(ctx: DrawCtx, columns: Column[]): void {
  ensureSpace(ctx, ROW_HEIGHT + 4);
  let x = MARGIN;
  ctx.page.drawLine({
    start: { x: MARGIN, y: ctx.y + 10 },
    end: { x: MARGIN + CONTENT_WIDTH, y: ctx.y + 10 },
    thickness: 0.6,
    color: rgb(0.2, 0.2, 0.2),
  });
  for (const column of columns) {
    const label = truncateToWidth(column.label, ctx.bold, 8, column.width - 4);
    const textWidth = ctx.bold.widthOfTextAtSize(label, 8);
    const textX = column.align === 'right' ? x + column.width - 2 - textWidth : x + 2;
    drawText(ctx, label, textX, ctx.y, { bold: true, size: 8 });
    x += column.width;
  }
  ctx.y -= ROW_HEIGHT;
}

function drawTableRow(
  ctx: DrawCtx,
  columns: Column[],
  values: Record<string, string>,
  options?: { bold?: boolean }
): void {
  ensureSpace(ctx, ROW_HEIGHT);
  let x = MARGIN;
  for (const column of columns) {
    const raw = values[column.key] ?? '';
    const font = options?.bold ? ctx.bold : ctx.font;
    const label = truncateToWidth(raw, font, 8, column.width - 4);
    const textWidth = font.widthOfTextAtSize(label, 8);
    const textX = column.align === 'right' ? x + column.width - 2 - textWidth : x + 2;
    drawText(ctx, label, textX, ctx.y, { bold: options?.bold, size: 8 });
    x += column.width;
  }
  ctx.y -= ROW_HEIGHT;
}

function departmentSummaryColumns(): Column[] {
  return [
    { key: 'department', label: 'Department', width: 130 },
    { key: 'items', label: 'Items', width: 40, align: 'right' },
    { key: 'onHand', label: 'On hand $', width: 74, align: 'right' },
    { key: 'counted', label: 'Counted $', width: 74, align: 'right' },
    { key: 'loss', label: 'Loss $', width: 70, align: 'right' },
    { key: 'gain', label: 'Gain $', width: 70, align: 'right' },
    { key: 'net', label: 'Net $', width: 82, align: 'right' },
  ];
}

function lineColumns(includeLocation: boolean): Column[] {
  if (includeLocation) {
    return [
      { key: 'item', label: 'Item', width: 150 },
      { key: 'location', label: 'Location', width: 70 },
      { key: 'onHand', label: 'On hand', width: 70, align: 'right' },
      { key: 'counted', label: 'Counted', width: 55, align: 'right' },
      { key: 'deltaUnits', label: 'Var units', width: 58, align: 'right' },
      { key: 'deltaDollars', label: 'Var $', width: 60, align: 'right' },
      { key: 'reason', label: 'Reason', width: 77 },
    ];
  }
  return [
    { key: 'item', label: 'Item', width: 190 },
    { key: 'onHand', label: 'On hand', width: 80, align: 'right' },
    { key: 'counted', label: 'Counted', width: 60, align: 'right' },
    { key: 'deltaUnits', label: 'Var units', width: 62, align: 'right' },
    { key: 'deltaDollars', label: 'Var $', width: 70, align: 'right' },
    { key: 'reason', label: 'Reason', width: 78 },
  ];
}

function lineValues(line: CountReviewLine, includeLocation: boolean): Record<string, string> {
  const values: Record<string, string> = {
    item: line.productName,
    onHand: onHandLabel(line),
    counted: formatUnits(line.countedQty),
    deltaUnits: line.pendingVendorCredit ? '-' : signedUnits(line.varianceUnits),
    deltaDollars: line.pendingVendorCredit ? '-' : signedMoney(line.varianceDollars),
    reason: [line.reasonCode, line.reasonNote].filter(Boolean).join(' - ') || '-',
  };
  if (includeLocation) values.location = locationLabel(line.location);
  return values;
}

function drawDepartmentSummary(ctx: DrawCtx, data: CountReportData): void {
  if (data.departmentReport.groups.length < 2) return;
  drawText(ctx, 'Department summary', MARGIN, ctx.y, { bold: true, size: 10 });
  ctx.y -= 14;
  const columns = departmentSummaryColumns();
  drawTableHeader(ctx, columns);
  for (const group of data.departmentReport.groups) {
    const broke = ensureSpace(ctx, ROW_HEIGHT);
    if (broke) drawTableHeader(ctx, columns);
    drawTableRow(ctx, columns, {
      department: group.departmentName,
      items: String(group.lineCount),
      onHand: formatCurrency(group.onHandValue),
      counted: formatCurrency(group.countedValue),
      loss: formatCurrency(group.lossDollars),
      gain: formatCurrency(group.gainDollars),
      net: signedMoney(group.netDollars),
    });
  }
  const total = data.departmentReport.storeTotal;
  const broke = ensureSpace(ctx, ROW_HEIGHT);
  if (broke) drawTableHeader(ctx, columns);
  drawTableRow(
    ctx,
    columns,
    {
      department: 'Store total',
      items: String(total.lineCount),
      onHand: formatCurrency(total.onHandValue),
      counted: formatCurrency(total.countedValue),
      loss: formatCurrency(total.lossDollars),
      gain: formatCurrency(total.gainDollars),
      net: signedMoney(total.netDollars),
    },
    { bold: true }
  );
  ctx.y -= 10;
}

export function capCountReportPdfLines(lines: CountReviewLine[]): {
  lines: CountReviewLine[];
  omitted: number;
} {
  if (lines.length <= COUNT_REPORT_PDF_LINE_CAP) return { lines, omitted: 0 };
  return {
    lines: lines.slice(0, COUNT_REPORT_PDF_LINE_CAP),
    omitted: lines.length - COUNT_REPORT_PDF_LINE_CAP,
  };
}

function drawLines(ctx: DrawCtx, data: CountReportData): void {
  const includeLocation = data.session.scopeLocation != null;
  const columns = lineColumns(includeLocation);
  const grouped = data.departmentReport.groups.length >= 2;
  const capped = capCountReportPdfLines(data.lines);
  const includedIds = new Set(capped.lines.map((line) => line.id));

  drawText(ctx, 'Count lines', MARGIN, ctx.y, { bold: true, size: 10 });
  ctx.y -= 14;
  if (capped.omitted > 0) {
    drawText(
      ctx,
      `Showing first ${COUNT_REPORT_PDF_LINE_CAP} of ${data.lines.length} lines. Department totals still include every counted line.`,
      MARGIN,
      ctx.y,
      { size: 8 }
    );
    ctx.y -= 12;
  }
  drawTableHeader(ctx, columns);

  const drawLine = (line: CountReviewLine) => {
    const broke = ensureSpace(ctx, ROW_HEIGHT);
    if (broke) drawTableHeader(ctx, columns);
    drawTableRow(ctx, columns, lineValues(line, includeLocation));
  };

  if (!grouped) {
    for (const line of capped.lines) drawLine(line);
    return;
  }

  for (const group of data.departmentReport.groups) {
    const visible = group.lines.filter((line) => includedIds.has(line.id));
    if (visible.length === 0) continue;
    const broke = ensureSpace(ctx, ROW_HEIGHT * 2);
    if (broke) drawTableHeader(ctx, columns);
    drawText(ctx, group.departmentName, MARGIN, ctx.y, { bold: true, size: 9 });
    ctx.y -= LINE_HEIGHT;
    for (const line of visible) drawLine(line);
    const subtotalBroke = ensureSpace(ctx, ROW_HEIGHT);
    if (subtotalBroke) drawTableHeader(ctx, columns);
    drawTableRow(
      ctx,
      columns,
      {
        item: `${group.departmentName} subtotal (${group.lineCount})`,
        location: '',
        onHand: formatCurrency(group.onHandValue),
        counted: formatCurrency(group.countedValue),
        deltaUnits: '',
        deltaDollars: signedMoney(group.netDollars),
        reason: '',
      },
      { bold: true }
    );
    ctx.y -= 4;
  }
}

function stampFooters(doc: PDFDocument, font: PDFFont): void {
  const pages = doc.getPages();
  const total = pages.length;
  pages.forEach((page, index) => {
    const label = pdfSafe(`Page ${index + 1} of ${total}`);
    const width = font.widthOfTextAtSize(label, 8);
    page.drawText(label, {
      x: PAGE_WIDTH - MARGIN - width,
      y: FOOTER_Y,
      size: 8,
      font,
      color: rgb(0.2, 0.2, 0.2),
    });
  });
}

export function assertCountReportPdfSize(pdfBytes: Uint8Array): void {
  if (pdfBytes.byteLength > COUNT_REPORT_PDF_MAX_BYTES) {
    throw new InventoryLedgerError(
      'Count report PDF is too large to download or email.',
      'COUNT_REPORT_PDF_TOO_LARGE',
      413
    );
  }
}

export async function buildCountReportPdf(data: CountReportData): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const ctx: DrawCtx = {
    doc,
    page: doc.addPage([PAGE_WIDTH, PAGE_HEIGHT]),
    font,
    bold,
    y: PAGE_HEIGHT - MARGIN,
  };

  drawHeader(ctx, data);
  drawDepartmentSummary(ctx, data);
  drawLines(ctx, data);
  stampFooters(doc, font);
  return doc.save();
}
