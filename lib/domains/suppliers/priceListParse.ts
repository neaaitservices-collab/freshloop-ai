import ExcelJS from 'exceljs';
import { Readable } from 'node:stream';

export const PRICE_LIST_TEMPLATE_CSV =
  'Supplier SKU,Product name,Pack,Unit cost,Unit\nEX-001,Example tomatoes,12x500g,24.99,units\n';

/** Marker persisted on PDF rows that still need clerk review before activation. */
export const PRICE_LIST_NEEDS_REVIEW_UNIT = 'needs_review';

export const MAX_XLSX_BYTES = 5 * 1024 * 1024;
export const MAX_PRICE_LIST_ROWS = 5_000;
export const MAX_PRICE_LIST_COLUMNS = 50;

export type ParsedPriceListRow = {
  line: number;
  supplierSku: string | null;
  rawName: string;
  packDescription: string | null;
  unitCost: number;
  unit: string;
  error?: string;
};

const HEADERS = new Set(['supplier sku', 'product name', 'pack', 'unit cost', 'unit']);

function normalizeHeader(value: string): string {
  return value.trim().toLowerCase();
}

function cellValueToString(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'object') {
    if ('richText' in value && Array.isArray(value.richText)) {
      return value.richText.map((part) => part.text).join('');
    }
    if ('result' in value) {
      return cellValueToString(value.result ?? '');
    }
    if ('text' in value && typeof value.text === 'string') {
      return value.text;
    }
  }
  return '';
}

function parseRowsFromMatrix(
  matrix: { cells: string[]; line: number }[],
  headerCells: string[]
): ParsedPriceListRow[] {
  const index = {
    sku: headerCells.findIndex((cell) => cell.includes('sku')),
    name: headerCells.findIndex((cell) => cell.includes('name')),
    pack: headerCells.findIndex((cell) => cell === 'pack'),
    cost: headerCells.findIndex((cell) => cell.includes('cost')),
    unit: headerCells.findIndex((cell) => cell === 'unit'),
  };
  const out: ParsedPriceListRow[] = [];
  for (const { cells, line } of matrix) {
    const rawName = index.name >= 0 ? cells[index.name] ?? '' : cells[0] ?? '';
    const costRaw = index.cost >= 0 ? cells[index.cost] ?? '' : '';
    const unitCost = Number(String(costRaw).replace(/[^0-9.-]/g, ''));
    const row: ParsedPriceListRow = {
      line,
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

export function parsePriceListCsv(text: string): ParsedPriceListRow[] {
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (lines.length === 0) return [];
  if (lines.length - 1 > MAX_PRICE_LIST_ROWS) {
    throw new Error(`Price list exceeds the maximum of ${MAX_PRICE_LIST_ROWS} rows.`);
  }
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

export async function parsePriceListXlsx(buffer: Buffer): Promise<ParsedPriceListRow[]> {
  if (buffer.byteLength > MAX_XLSX_BYTES) {
    throw new Error(
      `Spreadsheet exceeds the ${Math.round(MAX_XLSX_BYTES / (1024 * 1024))} MB limit.`
    );
  }

  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.read(Readable.from(buffer));
  const sheet = workbook.worksheets[0];
  if (!sheet) return [];

  if (sheet.rowCount > MAX_PRICE_LIST_ROWS) {
    throw new Error(`Price list exceeds the maximum of ${MAX_PRICE_LIST_ROWS} rows.`);
  }

  const colLimit = Math.min(Math.max(sheet.columnCount, 1), MAX_PRICE_LIST_COLUMNS);
  const stringRows: { cells: string[]; worksheetRow: number }[] = [];

  sheet.eachRow({ includeEmpty: true }, (row, rowNumber) => {
    const cells: string[] = [];
    for (let col = 1; col <= colLimit; col += 1) {
      cells.push(cellValueToString(row.getCell(col).value).trim());
    }
    stringRows.push({ cells, worksheetRow: rowNumber });
  });

  if (stringRows.length === 0) return [];

  let headerIndex = -1;
  for (let i = 0; i < stringRows.length; i += 1) {
    if (stringRows[i]?.cells.some((cell) => cell.length > 0)) {
      headerIndex = i;
      break;
    }
  }
  if (headerIndex < 0) return [];

  const headerCells = stringRows[headerIndex].cells.map((cell) => normalizeHeader(cell));
  const dataRows: { cells: string[]; line: number }[] = [];
  for (let i = headerIndex + 1; i < stringRows.length; i += 1) {
    const { cells, worksheetRow } = stringRows[i];
    if (cells.every((cell) => !cell)) continue;
    dataRows.push({ cells, line: worksheetRow });
  }

  const out = parseRowsFromMatrix(dataRows, headerCells);
  if (out.length > MAX_PRICE_LIST_ROWS) {
    throw new Error(`Price list exceeds the maximum of ${MAX_PRICE_LIST_ROWS} rows.`);
  }
  return out;
}

export async function parsePriceListUpload(input: {
  fileName: string;
  csvText?: string;
  fileBase64?: string;
}): Promise<{ rows: ParsedPriceListRow[]; byteLength: number }> {
  const lower = input.fileName.trim().toLowerCase();
  if (lower.endsWith('.xls')) {
    throw new Error(
      'Legacy .xls files are not supported. Save the spreadsheet as .xlsx or .csv and upload again.'
    );
  }
  if (lower.endsWith('.xlsx')) {
    if (!input.fileBase64) throw new Error('XLSX upload requires file content.');
    const buffer = Buffer.from(input.fileBase64, 'base64');
    return { rows: await parsePriceListXlsx(buffer), byteLength: buffer.byteLength };
  }
  const csvText = input.csvText ?? '';
  return { rows: parsePriceListCsv(csvText), byteLength: Buffer.byteLength(csvText, 'utf8') };
}