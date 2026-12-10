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