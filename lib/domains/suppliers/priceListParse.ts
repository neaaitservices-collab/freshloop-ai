import * as XLSX from 'xlsx';

export const PRICE_LIST_TEMPLATE_CSV =
  'Supplier SKU,Product name,Pack,Unit cost,Unit\nEX-001,Example tomatoes,12x500g,24.99,units\n';

export const PRICE_LIST_NEEDS_REVIEW_UNIT = 'needs_review';

export type ParsedPriceListRow = {
  line: number;
  supplierSku: string | null;
  rawName: string;
  packDescription: string | null;
  unitCost: number;
  unit: string;
  error?: string;
  needsReview?: boolean;
};

const HEADERS = new Set(['supplier sku', 'product name', 'pack', 'unit cost', 'unit']);

function normalizeHeader(value: string): string {
  return value.trim().toLowerCase();
}

export function parsePriceListCsv(text: string): ParsedPriceListRow[] {
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (lines.length === 0) return [];
  const headerCells = lines[0].split(',').map(normalizeHeader);
  const index = {
    sku: headerCells.findIndex((cell) => cell.includes('sku')),
    name: headerCells.findIndex((cell) => cell.includes('name')),
    pack: headerCells.findIndex((cell) => cell === 'pack'),
    cost: headerCells.findIndex((cell) => cell.includes('cost')),
    unit: headerCells.findIndex((cell) => cell === 'unit'),
  };
  const out: ParsedPriceListRow[] = [];
  for (let i = 1; i < lines.length; i += 1) {
    const cells = lines[i].split(',').map((cell) => cell.trim());
    const rawName = index.name >= 0 ? cells[index.name] ?? '' : cells[0] ?? '';
    const costRaw = index.cost >= 0 ? cells[index.cost] ?? '' : '';
    const unitCost = Number(costRaw.replace(/[^0-9.-]/g, ''));
    const row: ParsedPriceListRow = {
      line: i + 1,
      supplierSku: index.sku >= 0 ? cells[index.sku] || null : null,
      rawName,
      packDescription: index.pack >= 0 ? cells[index.pack] || null : null,
      unitCost,
      unit: index.unit >= 0 ? cells[index.unit] || 'units' : 'units',
    };
    if (!rawName) row.error = 'Missing product name';
    else if (!Number.isFinite(unitCost) || unitCost < 0) row.error = 'Invalid unit cost';
    out.push(row);
  }
  if (headerCells.every((cell) => !HEADERS.has(cell))) {
    return out.map((row) => ({ ...row, error: row.error ?? 'Unrecognized header row' }));
  }
  return out;
}

export function parsePriceListXlsx(buffer: Buffer): ParsedPriceListRow[] {
  const workbook = XLSX.read(buffer, { type: 'buffer' });
  const sheet = workbook.Sheets[workbook.SheetNames[0] ?? ''];
  if (!sheet) return [];
  const rows = XLSX.utils.sheet_to_json<(string | number | null)[]>(sheet, { header: 1, defval: '' });
  if (rows.length === 0) return [];
  const headerCells = rows[0].map((cell) => normalizeHeader(String(cell ?? '')));
  const index = {
    sku: headerCells.findIndex((cell) => cell.includes('sku')),
    name: headerCells.findIndex((cell) => cell.includes('name')),
    pack: headerCells.findIndex((cell) => cell === 'pack'),
    cost: headerCells.findIndex((cell) => cell.includes('cost')),
    unit: headerCells.findIndex((cell) => cell === 'unit'),
  };
  const out: ParsedPriceListRow[] = [];
  for (let i = 1; i < rows.length; i += 1) {
    const cells = rows[i].map((cell) => String(cell ?? '').trim());
    if (cells.every((cell) => !cell)) continue;
    const rawName = index.name >= 0 ? cells[index.name] ?? '' : cells[0] ?? '';
    const costRaw = index.cost >= 0 ? cells[index.cost] ?? '' : '';
    const unitCost = Number(String(costRaw).replace(/[^0-9.-]/g, ''));
    const row: ParsedPriceListRow = {
      line: i + 1,
      supplierSku: index.sku >= 0 ? cells[index.sku] || null : null,
      rawName,
      packDescription: index.pack >= 0 ? cells[index.pack] || null : null,
      unitCost,
      unit: index.unit >= 0 ? cells[index.unit] || 'units' : 'units',
    };
    if (!rawName) row.error = 'Missing product name';
    else if (!Number.isFinite(unitCost) || unitCost < 0) row.error = 'Invalid unit cost';
    out.push(row);
  }
  if (headerCells.every((cell) => !HEADERS.has(cell))) {
    return out.map((row) => ({ ...row, error: row.error ?? 'Unrecognized header row' }));
  }
  return out;
}

export function isPriceListPdfFileName(fileName: string): boolean {
  return fileName.trim().toLowerCase().endsWith('.pdf');
}

export function parsePriceListUpload(input: { fileName: string; csvText?: string; fileBase64?: string }): {
  rows: ParsedPriceListRow[];
  byteLength: number;
} {
  const lower = input.fileName.trim().toLowerCase();
  if (isPriceListPdfFileName(input.fileName)) {
    throw new Error('PDF uploads are parsed on the server.');
  }
  if (lower.endsWith('.xlsx') || lower.endsWith('.xls')) {
    if (!input.fileBase64) throw new Error('XLSX upload requires file content.');
    const buffer = Buffer.from(input.fileBase64, 'base64');
    return { rows: parsePriceListXlsx(buffer), byteLength: buffer.byteLength };
  }
  const csvText = input.csvText ?? '';
  return { rows: parsePriceListCsv(csvText), byteLength: Buffer.byteLength(csvText, 'utf8') };
}