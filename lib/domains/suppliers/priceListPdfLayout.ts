import type { ParsedPriceListRow } from '@/lib/domains/suppliers/priceListParse';

export type PriceListPdfLayoutItem = {
  str: string;
  transform: number[];
  width?: number;
};

export type PriceListPdfLayoutPage = {
  items: PriceListPdfLayoutItem[];
  width: number;
  height: number;
};

export type PriceListLayoutRow = ParsedPriceListRow & { needsReview?: boolean };

const PRICE_TOKEN = /^\$?\d+[.,]\d{1,2}$/;
const PRICE_CLUSTER_TOLERANCE_PT = 18;
const MIN_PRICE_COLUMN_SEPARATION_PT = 80;
const ROW_Y_TOLERANCE = 3;
const DEFAULT_UNIT = 'case';

const UNIT_WORDS = new Set([
  'case',
  'cases',
  'cs',
  'flat',
  'flats',
  'bag',
  'bags',
  'crate',
  'crates',
  'each',
  'ea',
  'lb',
  'lbs',
  'kg',
  'oz',
  'g',
  'bunch',
  'bunches',
  'bin',
  'bins',
  'box',
  'boxes',
  'pack',
  'packs',
  'clamshell',
  'clamshells',
  'pint',
  'pints',
  'unit',
  'units',
]);

const PACK_WORDS = new Set([
  ...UNIT_WORDS,
  'bulk',
  'heap',
  'heaped',
  'plastic',
  'plstc',
  'jumbo',
  'fancy',
  'master',
  'mstr',
]);

const ORIGIN_WORDS = new Set(['usa', 'cdn', 'qc', 'que', 'ontario', 'canada', 'mexico', 'mex']);
const PROCESSING_SECTIONS = new Set(['peeled', 'fruits', 'vegetables']);

const SKIP_LINE =
  /price sheet|price list for the week|prices subject to change|report generated|authorizes you to use|may not disclose|produce item/i;

type PositionedItem = {
  str: string;
  x: number;
  y: number;
  width: number;
};

type PriceCluster = {
  x: number;
  end: number;
  count: number;
};

function itemWidth(item: PriceListPdfLayoutItem): number {
  if (typeof item.width === 'number' && item.width > 0) return item.width;
  return Math.max(4, item.str.length * 5.5);
}

function positionedItems(items: PriceListPdfLayoutItem[]): PositionedItem[] {
  return items
    .map((item) => ({
      str: item.str ?? '',
      x: item.transform[4] ?? 0,
      y: item.transform[5] ?? 0,
      width: itemWidth(item),
    }))
    .filter((item) => item.str.trim().length > 0);
}

export function isPriceListPriceToken(value: string): boolean {
  return PRICE_TOKEN.test(value.trim());
}

function parsePriceToken(value: string): number {
  return Number(value.replace(/[^0-9.-]/g, '').replace(',', '.'));
}

function clusterPriceColumns(items: PositionedItem[]): PriceCluster[] {
  const prices = items
    .filter((item) => isPriceListPriceToken(item.str))
    .sort((a, b) => a.x - b.x);
  const clusters: Array<{ xs: number[]; ends: number[] }> = [];
  for (const price of prices) {
    const current = clusters[clusters.length - 1];
    const mean = current ? current.xs.reduce((sum, x) => sum + x, 0) / current.xs.length : null;
    if (current && mean != null && Math.abs(price.x - mean) <= PRICE_CLUSTER_TOLERANCE_PT) {
      current.xs.push(price.x);
      current.ends.push(price.x + price.width);
    } else {
      clusters.push({ xs: [price.x], ends: [price.x + price.width] });
    }
  }
  return clusters.map((cluster) => ({
    x: cluster.xs.reduce((sum, x) => sum + x, 0) / cluster.xs.length,
    end: Math.max(...cluster.ends),
    count: cluster.xs.length,
  }));
}

function columnBoundaries(items: PositionedItem[], clusters: PriceCluster[]): number[] {
  const boundaries: number[] = [];
  for (let index = 0; index < clusters.length - 1; index += 1) {
    const priceEnd = clusters[index]!.end;
    const nextPriceX = clusters[index + 1]!.x;
    const nextStarts = items
      .filter((item) => item.x > priceEnd + 0.5 && item.x < nextPriceX)
      .map((item) => item.x);
    const nextStart = nextStarts.length > 0 ? Math.min(...nextStarts) : priceEnd + 2;
    boundaries.push((priceEnd + nextStart) / 2);
  }
  return boundaries;
}

function columnIndexForX(x: number, boundaries: number[]): number {
  for (let index = 0; index < boundaries.length; index += 1) {
    if (x < boundaries[index]!) return index;
  }
  return boundaries.length;
}

export function priceListPdfLooksMultiColumn(pages: PriceListPdfLayoutPage[]): boolean {
  return pages.some((page) => {
    const clusters = clusterPriceColumns(positionedItems(page.items)).filter(
      (cluster, index, all) =>
        index === 0 || cluster.x - all[index - 1]!.x >= MIN_PRICE_COLUMN_SEPARATION_PT
    );
    return clusters.length >= 2;
  });
}

function groupRows(items: PositionedItem[]): PositionedItem[][] {
  const sorted = [...items].sort((a, b) => {
    if (Math.abs(a.y - b.y) > ROW_Y_TOLERANCE) return b.y - a.y;
    return a.x - b.x;
  });
  const rows: PositionedItem[][] = [];
  for (const item of sorted) {
    const current = rows[rows.length - 1];
    const rowY = current?.[0]?.y;
    if (current && rowY != null && Math.abs(rowY - item.y) <= ROW_Y_TOLERANCE) {
      current.push(item);
    } else {
      rows.push([item]);
    }
  }
  for (const row of rows) row.sort((a, b) => a.x - b.x);
  return rows;
}

function lettersOnly(value: string): string {
  return value.replace(/[^A-Za-z]/g, '');
}

function isMostlyUppercase(value: string): boolean {
  const letters = lettersOnly(value);
  if (letters.length < 3) return false;
  const upper = letters.replace(/[^A-Z]/g, '').length;
  return upper / letters.length >= 0.8;
}

function titleCaseLabel(value: string): string {
  return value
    .toLowerCase()
    .replace(/\b([a-z])/g, (char) => char.toUpperCase())
    .replace(/\bQc\b/g, 'QC')
    .replace(/\bUsa\b/g, 'USA');
}

function normalizeUnitWord(value: string): string | null {
  const singular = value.trim().toLowerCase();
  if (!UNIT_WORDS.has(singular)) return null;
  if (singular === 'cases' || singular === 'cs') return 'case';
  if (singular === 'flats') return 'flat';
  if (singular === 'bags') return 'bag';
  if (singular === 'crates') return 'crate';
  if (singular === 'lbs') return 'lb';
  if (singular === 'bunches') return 'bunch';
  if (singular === 'bins') return 'bin';
  if (singular === 'boxes') return 'box';
  if (singular === 'packs') return 'pack';
  if (singular === 'clamshells') return 'clamshell';
  if (singular === 'pints') return 'pint';
  if (singular === 'ea') return 'each';
  if (singular === 'units' || singular === 'unit') return 'case';
  return singular;
}

function isNumericPackToken(value: string): boolean {
  const token = value.trim();
  if (!token) return false;
  if (/^\d+x\d+([./]\d+)?\s*(lb|lbs|kg|oz|g|l)?$/i.test(token)) return true;
  if (/^\d+(\.\d+)?\s*(lb|lbs|kg|oz|g|ml|l|lt)$/i.test(token)) return true;
  if (/^\d+\/\d+$/.test(token)) return true;
  if (/^\d+(\.\d+)?$/.test(token) && !isPriceListPriceToken(token)) return true;
  if (/^size\s*\d+$/i.test(token)) return true;
  if (/^\d+\s*x\s*\d+/i.test(token)) return true;
  if (/^#\d+$/.test(token)) return true;
  return false;
}

function isPackToken(value: string): boolean {
  const token = value.trim();
  if (!token) return false;
  if (normalizeUnitWord(token)) return true;
  if (PACK_WORDS.has(token.toLowerCase())) return true;
  return isNumericPackToken(token);
}

function splitNameAndPack(tokens: string[]): {
  nameTokens: string[];
  packTokens: string[];
  unitWord: string | null;
} {
  const nameTokens: string[] = [];
  const packTokens: string[] = [];
  let unitWord: string | null = null;
  for (const token of tokens) {
    const unit = normalizeUnitWord(token);
    if (unit) unitWord = unit;
    if (isPackToken(token)) {
      packTokens.push(token);
      continue;
    }
    nameTokens.push(token);
  }
  return { nameTokens, packTokens, unitWord };
}

function displayProductName(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return '';
  if (isMostlyUppercase(trimmed)) return titleCaseLabel(trimmed);
  return trimmed;
}

function sectionStem(section: string): string {
  return section.toLowerCase().replace(/[^a-z]/g, '').replace(/s$/, '');
}

function itemContainsSection(itemName: string, section: string): boolean {
  const item = itemName.toLowerCase();
  const header = section.toLowerCase();
  if (item.includes(header)) return true;
  const stem = sectionStem(section);
  return stem.length >= 4 && item.includes(stem);
}

function composeProductName(section: string | null, itemName: string): string {
  const item = displayProductName(itemName);
  const header = section?.trim() ?? '';
  if (!item) return header ? titleCaseLabel(header) : '';
  if (!header) return item;
  if (PROCESSING_SECTIONS.has(header.toLowerCase())) return item;
  if (itemContainsSection(item, header)) return item;
  return `${titleCaseLabel(header)} ${item}`;
}

function isOriginOnlyName(itemName: string): boolean {
  const tokens = itemName.trim().split(/\s+/).filter(Boolean);
  return tokens.length > 0 && tokens.every((token) => ORIGIN_WORDS.has(token.toLowerCase()));
}

function rowHasNameToken(items: PositionedItem[]): boolean {
  return items.some((item) => {
    const token = item.str.trim();
    if (!token || isPriceListPriceToken(token) || normalizeUnitWord(token) || isNumericPackToken(token)) {
      return false;
    }
    return /[A-Za-z]/.test(token);
  });
}

function rowHasPriceToken(items: PositionedItem[]): boolean {
  return items.some((item) => isPriceListPriceToken(item.str));
}

function rowHasPackToken(items: PositionedItem[]): boolean {
  return items.some((item) => isPackToken(item.str.trim()));
}

/** Some sheets print a left-column pack/price in the next column's x-range. */
function repairShiftedPackPrice(buckets: PositionedItem[][]): void {
  for (let index = 0; index < buckets.length - 1; index += 1) {
    const left = buckets[index]!;
    const right = buckets[index + 1]!;
    if (!rowHasNameToken(left) || rowHasPriceToken(left) || rowHasPackToken(left)) continue;
    if (rowHasNameToken(right) || !rowHasPriceToken(right)) continue;
    left.push(...right);
    right.length = 0;
  }
}

function shouldSkipLine(text: string): boolean {
  if (!text.trim()) return true;
  if (SKIP_LINE.test(text)) return true;
  if (/^(size\s*)+$/i.test(text.trim())) return true;
  return false;
}

function parseColumnRows(columnRows: PositionedItem[][]): PriceListLayoutRow[] {
  const rows: PriceListLayoutRow[] = [];
  let section: string | null = null;
  let parentName = '';
  let lineNumber = 0;

  for (const row of columnRows) {
    const tokens = row.map((item) => item.str.trim()).filter(Boolean);
    if (tokens.length === 0) continue;
    const lineText = tokens.join(' ');
    if (shouldSkipLine(lineText)) continue;

    const priceTokens = tokens.filter((token) => isPriceListPriceToken(token));
    const priceToken = priceTokens[priceTokens.length - 1] ?? null;
    const withoutPrice = tokens.filter((token) => token !== priceToken);
    const { nameTokens, packTokens, unitWord } = splitNameAndPack(withoutPrice);
    const packDescription = packTokens.length > 0 ? packTokens.join(' ') : null;
    const rawItemName = nameTokens.join(' ').trim();

    if (!priceToken) {
      if (rawItemName && isOriginOnlyName(rawItemName)) {
        parentName = composeProductName(section, rawItemName);
        continue;
      }
      if (rawItemName && isMostlyUppercase(rawItemName) && packTokens.length === 0) {
        section = rawItemName;
        parentName = '';
        continue;
      }
      if (rawItemName && isMostlyUppercase(rawItemName) && packTokens.length > 0 && nameTokens.length === 1) {
        section = rawItemName;
        parentName = composeProductName(section, '');
        continue;
      }
      if (rawItemName) {
        if (isMostlyUppercase(nameTokens[0] ?? '') && nameTokens.length > 1 && !isOriginOnlyName(nameTokens[0] ?? '')) {
          section = nameTokens[0]!;
          parentName = composeProductName(section, nameTokens.slice(1).join(' '));
        } else {
          parentName = composeProductName(section, rawItemName);
        }
      }
      continue;
    }

    let productName = rawItemName;
    if (rawItemName && isOriginOnlyName(rawItemName)) {
      productName = rawItemName;
    } else if (rawItemName && isMostlyUppercase(nameTokens[0] ?? '') && nameTokens.length > 1) {
      section = nameTokens[0]!;
      productName = nameTokens.slice(1).join(' ');
    } else if (rawItemName && isMostlyUppercase(rawItemName) && nameTokens.length === 1) {
      section = rawItemName;
      productName = rawItemName;
    }

    const contextualName = productName
      ? composeProductName(section, productName)
      : parentName || (section ? titleCaseLabel(section) : '');
    if (productName) parentName = contextualName;

    const unitCost = parsePriceToken(priceToken);
    const nameUnit =
      nameTokens
        .flatMap((token) => token.split(/[^A-Za-z]+/).filter(Boolean))
        .map((word) => normalizeUnitWord(word))
        .find((word) => word != null) ?? null;
    const unit = unitWord ?? nameUnit ?? DEFAULT_UNIT;
    lineNumber += 1;
    const parsed: PriceListLayoutRow = {
      line: lineNumber,
      supplierSku: null,
      rawName: contextualName,
      packDescription,
      unitCost,
      unit,
    };
    if (!contextualName) parsed.error = 'Missing product name';
    else if (!Number.isFinite(unitCost) || unitCost < 0) parsed.error = 'Invalid unit cost';
    rows.push(parsed);
  }
  return rows;
}

function parsePageColumns(page: PriceListPdfLayoutPage): PriceListLayoutRow[] {
  const items = positionedItems(page.items);
  const clusters = clusterPriceColumns(items).filter(
    (cluster, index, all) =>
      index === 0 || cluster.x - all[index - 1]!.x >= MIN_PRICE_COLUMN_SEPARATION_PT
  );
  if (clusters.length < 2) return [];
  const boundaries = columnBoundaries(items, clusters);
  const columns: PositionedItem[][] = Array.from({ length: clusters.length }, () => []);
  for (const visualRow of groupRows(items)) {
    const buckets: PositionedItem[][] = Array.from({ length: clusters.length }, () => []);
    for (const item of visualRow) {
      buckets[columnIndexForX(item.x, boundaries)]!.push(item);
    }
    repairShiftedPackPrice(buckets);
    for (let index = 0; index < buckets.length; index += 1) {
      columns[index]!.push(...buckets[index]!);
    }
  }
  const out: PriceListLayoutRow[] = [];
  for (const column of columns) {
    out.push(...parseColumnRows(groupRows(column)));
  }
  return out;
}

/** Parse a multi-column produce price list using PDF text positions. */
export function parsePriceListPdfLayout(pages: PriceListPdfLayoutPage[]): PriceListLayoutRow[] {
  if (!priceListPdfLooksMultiColumn(pages)) return [];
  const rows: PriceListLayoutRow[] = [];
  let line = 0;
  for (const page of pages) {
    for (const row of parsePageColumns(page)) {
      line += 1;
      rows.push({ ...row, line });
    }
  }
  return rows;
}

export const PRICE_LIST_LAYOUT_DEFAULT_UNIT = DEFAULT_UNIT;
