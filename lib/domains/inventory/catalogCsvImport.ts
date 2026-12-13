import { Department, Prisma, UnitType } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import { departmentIdColumns } from '@/lib/domains/catalog/departmentRef';
import { loadDepartmentCodeMap } from '@/lib/domains/catalog/departmentRefStore';
import { invalidateInventoryCaches } from '@/lib/domains/inventory/inventoryCache';
import { receivingDepartment } from '@/lib/domains/inventory/receivingDepartment';
import { CsvParseError, parseCsv } from '@/lib/domains/inventory/csvSalesParse';
import { sanitizePlainText } from '@/lib/security/sanitize';

export const CATALOG_IMPORT_MAX_BYTES = 2 * 1024 * 1024;
export const CATALOG_IMPORT_MAX_ROWS = 5_000;

export const CATALOG_IMPORT_TEMPLATE_CSV =
  'Name,Barcode,Department,Retail Price,Unit Type\nExample Apples,4011,Produce,2.99,each\n';

export type CatalogCsvConflict = {
  rowIndex: number;
  name: string;
  barcode: string | null;
  reason: string;
};

export type CatalogCsvPreviewRow = {
  rowIndex: number;
  name: string;
  barcode: string | null;
  department: string;
  retailPrice: number | null;
  unitType: string;
  action: 'create' | 'update' | 'skip';
  reason?: string;
};

export type CatalogCsvImportResult = {
  dryRun: boolean;
  totalRows: number;
  created: number;
  updated: number;
  skipped: number;
  conflicts: CatalogCsvConflict[];
  sampleRows: CatalogCsvPreviewRow[];
};

type ParsedCatalogRow = {
  rowIndex: number;
  name: string;
  barcode: string | null;
  department: Department;
  retailPrice: number | null;
  unitType: UnitType;
};

const HEADER_ALIASES: Record<
  string,
  'name' | 'barcode' | 'department' | 'retailPrice' | 'unitType'
> = {
  name: 'name',
  'item name': 'name',
  product: 'name',
  barcode: 'barcode',
  sku: 'barcode',
  plu: 'barcode',
  upc: 'barcode',
  department: 'department',
  'retail price': 'retailPrice',
  price: 'retailPrice',
  'unit type': 'unitType',
  unit: 'unitType',
};

function normalizeHeader(cell: string): string {
  return cell.trim().toLowerCase().replace(/\s+/g, ' ');
}

function assertCsvPayload(csv: string): void {
  if (!csv.trim()) {
    throw new Error('CSV is empty. Add a header row and at least one item.');
  }
  if (Buffer.byteLength(csv, 'utf8') > CATALOG_IMPORT_MAX_BYTES) {
    throw new Error('That CSV is too large. The limit is 2 MB.');
  }
}

function parseUnitType(raw: string | undefined): UnitType {
  const value = raw?.trim().toLowerCase() ?? '';
  if (value === 'lb' || value === 'lbs') return UnitType.LBS;
  return UnitType.UNIT;
}

function parseRetailPrice(raw: string | undefined): number | null {
  if (!raw?.trim()) return null;
  const parsed = Number(raw.replace(/[$,]/g, '').trim());
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return Number(parsed.toFixed(2));
}

function resolveDepartment(raw: string | undefined, itemName: string): Department {
  const fromColumn = receivingDepartment(raw);
  if (fromColumn) return fromColumn as Department;
  const fromName = receivingDepartment(itemName);
  if (fromName) return fromName as Department;
  return Department.PRODUCE;
}

function trimBarcode(value: string | undefined): string | null {
  if (!value?.trim()) return null;
  const trimmed = sanitizePlainText(value.trim(), 64);
  return trimmed || null;
}

export function mapCatalogCsvHeaders(headers: string[]): Record<string, number> {
  const index: Record<string, number> = {};
  headers.forEach((header, i) => {
    const key = HEADER_ALIASES[normalizeHeader(header)];
    if (key && index[key] === undefined) index[key] = i;
  });
  if (index.name === undefined) {
    throw new Error('CSV must include a Name column (Item Name or Product also work).');
  }
  return index;
}

export function parseCatalogCsvRows(csv: string): ParsedCatalogRow[] {
  assertCsvPayload(csv);
  let matrix: string[][];
  try {
    matrix = parseCsv(csv);
  } catch (error) {
    if (error instanceof CsvParseError) {
      throw new Error(error.message);
    }
    throw error;
  }
  if (matrix.length < 2) {
    throw new Error('CSV must include a header row and at least one data row.');
  }
  const [headerRow, ...dataRows] = matrix;
  const columnIndex = mapCatalogCsvHeaders(headerRow);
  if (dataRows.length > CATALOG_IMPORT_MAX_ROWS) {
    throw new Error(`CSV has too many rows. The limit is ${CATALOG_IMPORT_MAX_ROWS.toLocaleString()}.`);
  }

  const parsed: ParsedCatalogRow[] = [];
  dataRows.forEach((cells, offset) => {
    const rowIndex = offset + 2;
    const read = (key: string) => {
      const idx = columnIndex[key];
      return idx === undefined ? '' : (cells[idx] ?? '');
    };
    const name = sanitizePlainText(read('name').trim(), 160);
    if (!name) return;
    const barcode = trimBarcode(read('barcode'));
    parsed.push({
      rowIndex,
      name,
      barcode,
      department: resolveDepartment(read('department'), name),
      retailPrice: parseRetailPrice(read('retailPrice')),
      unitType: parseUnitType(read('unitType')),
    });
  });

  if (parsed.length === 0) {
    throw new Error('No valid item rows were found. Each row needs a Name.');
  }
  return parsed;
}

type CatalogProductSnap = {
  id: string;
  name: string;
  barcode: string | null;
  retailPrice: number | null;
  department: Department;
};

type CatalogIndex = {
  byBarcode: Map<string, string>;
  byName: Map<string, string>;
  products: Map<string, CatalogProductSnap>;
};

function buildCatalogIndex(rows: CatalogProductSnap[]): CatalogIndex {
  const byBarcode = new Map<string, string>();
  const byName = new Map<string, string>();
  const products = new Map<string, CatalogProductSnap>();
  for (const row of rows) {
    products.set(row.id, row);
    if (row.barcode?.trim()) byBarcode.set(row.barcode.trim(), row.id);
    const key = row.name.trim().toLowerCase();
    if (!byName.has(key)) byName.set(key, row.id);
  }
  return { byBarcode, byName, products };
}

function needsPriceFill(value: number | null | undefined): boolean {
  return value === null || value === undefined || value <= 0;
}

export function planCatalogCsvImport(input: {
  rows: ParsedCatalogRow[];
  catalog: CatalogIndex;
}): {
  plans: CatalogCsvPreviewRow[];
  conflicts: CatalogCsvConflict[];
  created: number;
  updated: number;
  skipped: number;
} {
  const conflicts: CatalogCsvConflict[] = [];
  const plans: CatalogCsvPreviewRow[] = [];
  const seenBarcode = new Map<string, number>();
  let created = 0;
  let updated = 0;
  let skipped = 0;

  const barcodeIndex = new Map(input.catalog.byBarcode);

  for (const row of input.rows) {
    if (row.barcode) {
      const prior = seenBarcode.get(row.barcode);
      if (prior !== undefined) {
        conflicts.push({
          rowIndex: row.rowIndex,
          name: row.name,
          barcode: row.barcode,
          reason: `Duplicate barcode in CSV (also on row ${prior}).`,
        });
        plans.push({
          rowIndex: row.rowIndex,
          name: row.name,
          barcode: row.barcode,
          department: row.department,
          retailPrice: row.retailPrice,
          unitType: row.unitType,
          action: 'skip',
          reason: 'Duplicate barcode in file.',
        });
        skipped += 1;
        continue;
      }
      seenBarcode.set(row.barcode, row.rowIndex);
    }

    let productId: string | null = null;
    if (row.barcode) {
      productId = barcodeIndex.get(row.barcode) ?? null;
    }
    if (!productId) {
      productId = input.catalog.byName.get(row.name.trim().toLowerCase()) ?? null;
    }

    if (productId) {
      const product = input.catalog.products.get(productId);
      if (!product) {
        skipped += 1;
        continue;
      }
      if (row.barcode && product.barcode?.trim() && product.barcode.trim() !== row.barcode) {
        conflicts.push({
          rowIndex: row.rowIndex,
          name: row.name,
          barcode: row.barcode,
          reason: 'Barcode differs from the catalog item matched by name.',
        });
        plans.push({
          rowIndex: row.rowIndex,
          name: row.name,
          barcode: row.barcode,
          department: row.department,
          retailPrice: row.retailPrice,
          unitType: row.unitType,
          action: 'skip',
          reason: 'Barcode mismatch.',
        });
        skipped += 1;
        continue;
      }
      if (row.barcode && !(product.barcode?.trim())) {
        const owner = barcodeIndex.get(row.barcode);
        if (owner && owner !== productId) {
          conflicts.push({
            rowIndex: row.rowIndex,
            name: row.name,
            barcode: row.barcode,
            reason: 'Barcode already assigned to another catalog item.',
          });
          plans.push({
            rowIndex: row.rowIndex,
            name: row.name,
            barcode: row.barcode,
            department: row.department,
            retailPrice: row.retailPrice,
            unitType: row.unitType,
            action: 'skip',
            reason: 'Barcode collision.',
          });
          skipped += 1;
          continue;
        }
      }
      const touch =
        (row.barcode && !(product.barcode?.trim())) ||
        (row.retailPrice != null && needsPriceFill(product.retailPrice)) ||
        product.department !== row.department;
      if (!touch) {
        plans.push({
          rowIndex: row.rowIndex,
          name: row.name,
          barcode: row.barcode,
          department: row.department,
          retailPrice: row.retailPrice,
          unitType: row.unitType,
          action: 'skip',
          reason: 'Already up to date.',
        });
        skipped += 1;
        continue;
      }
      plans.push({
        rowIndex: row.rowIndex,
        name: row.name,
        barcode: row.barcode,
        department: row.department,
        retailPrice: row.retailPrice,
        unitType: row.unitType,
        action: 'update',
      });
      updated += 1;
      continue;
    }

    if (row.barcode && barcodeIndex.has(row.barcode)) {
      conflicts.push({
        rowIndex: row.rowIndex,
        name: row.name,
        barcode: row.barcode,
        reason: 'Barcode already assigned to another catalog item.',
      });
      plans.push({
        rowIndex: row.rowIndex,
        name: row.name,
        barcode: null,
        department: row.department,
        retailPrice: row.retailPrice,
        unitType: row.unitType,
        action: 'create',
        reason: 'Created without barcode (collision).',
      });
      created += 1;
      continue;
    }

    plans.push({
      rowIndex: row.rowIndex,
      name: row.name,
      barcode: row.barcode,
      department: row.department,
      retailPrice: row.retailPrice,
      unitType: row.unitType,
      action: 'create',
    });
    if (row.barcode) barcodeIndex.set(row.barcode, `pending-${row.rowIndex}`);
    created += 1;
  }

  return { plans, conflicts, created, updated, skipped };
}

export async function importCatalogCsv(input: {
  csv: string;
  dryRun?: boolean;
}): Promise<CatalogCsvImportResult> {
  const rows = parseCatalogCsvRows(input.csv);
  const dryRun = input.dryRun === true;

  const products = await prisma.product.findMany({
    where: { catalogActive: true },
    select: {
      id: true,
      name: true,
      barcode: true,
      retailPrice: true,
      department: true,
    },
  });

  const catalog = buildCatalogIndex(products);
  const planned = planCatalogCsvImport({ rows, catalog });

  if (dryRun) {
    return {
      dryRun: true,
      totalRows: rows.length,
      created: planned.created,
      updated: planned.updated,
      skipped: planned.skipped,
      conflicts: planned.conflicts,
      sampleRows: planned.plans.slice(0, 25),
    };
  }

  const departmentIds = await loadDepartmentCodeMap();
  const storeDefaultPar = await prisma.storeSetting
    .findFirst({ orderBy: { updatedAt: 'desc' }, select: { defaultParCases: true } })
    .then((row) => row?.defaultParCases ?? 2);

  let created = 0;
  let updated = 0;
  let skipped = planned.skipped;

  for (const row of rows) {
    const preview = planned.plans.find((plan) => plan.rowIndex === row.rowIndex);
    if (!preview || preview.action === 'skip') continue;

    let productId: string | null = null;
    if (row.barcode) {
      productId =
        catalog.byBarcode.get(row.barcode) ??
        (await prisma.product.findFirst({
          where: { barcode: row.barcode, catalogActive: true },
          select: { id: true },
        }))?.id ??
        null;
    }
    if (!productId) {
      productId =
        catalog.byName.get(row.name.trim().toLowerCase()) ??
        (
          await prisma.product.findFirst({
            where: { name: { equals: row.name, mode: 'insensitive' }, catalogActive: true },
            select: { id: true },
          })
        )?.id ??
        null;
    }

    if (productId) {
      const existing = await prisma.product.findUnique({
        where: { id: productId },
        select: { barcode: true, retailPrice: true, department: true },
      });
      if (!existing) continue;
      const data: Prisma.ProductUpdateInput = {};
      if (row.barcode && !(existing.barcode?.trim())) data.barcode = row.barcode;
      if (row.retailPrice != null && needsPriceFill(existing.retailPrice)) {
        data.retailPrice = row.retailPrice;
        data.regularRetailPrice = row.retailPrice;
      }
      if (existing.department !== row.department) {
        data.department = row.department;
        Object.assign(data, departmentIdColumns(row.department, departmentIds));
      }
      if (Object.keys(data).length === 0) continue;
      try {
        await prisma.product.update({ where: { id: productId }, data });
        updated += 1;
      } catch (error) {
        if (
          typeof error === 'object' &&
          error !== null &&
          'code' in error &&
          (error as { code?: string }).code === 'P2002'
        ) {
          planned.conflicts.push({
            rowIndex: row.rowIndex,
            name: row.name,
            barcode: row.barcode,
            reason: 'Barcode already assigned to another catalog item.',
          });
          skipped += 1;
          continue;
        }
        throw error;
      }
      continue;
    }

    let barcode = row.barcode;
    if (barcode) {
      const taken = await prisma.product.findFirst({
        where: { barcode },
        select: { id: true },
      });
      if (taken) {
        barcode = null;
        planned.conflicts.push({
          rowIndex: row.rowIndex,
          name: row.name,
          barcode: row.barcode,
          reason: 'Barcode already assigned to another catalog item.',
        });
      }
    }

    const product = await prisma.product.create({
      data: {
        name: row.name,
        department: row.department,
        ...departmentIdColumns(row.department, departmentIds),
        unitType: row.unitType,
        catalogActive: true,
        barcode,
        ...(row.retailPrice != null
          ? { retailPrice: row.retailPrice, regularRetailPrice: row.retailPrice }
          : {}),
        parCases: storeDefaultPar,
        casePackSize: 1,
        receivePackSize: 1,
        splitFactor: 1,
      },
      select: { id: true, name: true, barcode: true },
    });
    if (product.barcode?.trim()) catalog.byBarcode.set(product.barcode.trim(), product.id);
    catalog.byName.set(product.name.trim().toLowerCase(), product.id);
    created += 1;
  }

  invalidateInventoryCaches();

  return {
    dryRun: false,
    totalRows: rows.length,
    created,
    updated,
    skipped,
    conflicts: planned.conflicts,
    sampleRows: planned.plans.slice(0, 25),
  };
}