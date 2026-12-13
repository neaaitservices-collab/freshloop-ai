import { loadActiveSupplierProductLinks } from '@/lib/domains/receiving/supplierProductMatch';

export const SUPPLIER_OCR_HINTS_MAX_ENTRIES = 60;

export type SupplierOcrHint = {
  code: string | null;
  printedName: string | null;
  productName: string;
};

/** Known supplier catalog links for OCR disambiguation. Missing table or empty supplier → []. */
export async function loadSupplierOcrHints(supplierId: string): Promise<SupplierOcrHint[]> {
  const id = supplierId.trim();
  if (!id) return [];
  try {
    const links = await loadActiveSupplierProductLinks(id);
    const grouped = new Map<string, SupplierOcrHint>();
    for (const link of links) {
      let row = grouped.get(link.productId);
      if (!row) {
        row = { code: null, printedName: null, productName: link.productName.trim() || link.productId };
        grouped.set(link.productId, row);
      }
      if (link.matchType === 'code' && !row.code) {
        row.code = link.printedValue.trim() || null;
      }
      if (link.matchType === 'name' && !row.printedName) {
        row.printedName = link.printedValue.trim() || null;
      }
    }
    return [...grouped.values()].slice(0, SUPPLIER_OCR_HINTS_MAX_ENTRIES);
  } catch {
    return [];
  }
}

function hintLine(hint: SupplierOcrHint): string {
  const code = hint.code?.trim() ? `[${hint.code.trim()}]` : '';
  const printed = hint.printedName?.trim() || hint.productName.trim();
  const catalog = hint.productName.trim();
  const arrow = printed && catalog && printed !== catalog ? ` -> ${catalog}` : catalog ? ` -> ${catalog}` : '';
  const left = code ? `${code} ${printed}`.trim() : printed;
  return `- ${left}${arrow}`;
}

/** Compact reference block for Gemini OCR; empty when there are no hints or only whitespace. */
export function formatSupplierOcrHintsPrompt(hints: readonly SupplierOcrHint[], maxChars = 2400): string {
  if (hints.length === 0) return '';
  const header =
    'KNOWN ITEMS FOR THIS SUPPLIER (use only to disambiguate blurry/abbreviated text; never invent lines not printed on the invoice):';
  const lines: string[] = [header];
  let size = header.length;
  for (const hint of hints) {
    const line = hintLine(hint);
    const add = size === header.length ? line.length + 1 : line.length + 1;
    if (size + add > maxChars) break;
    lines.push(line);
    size += add;
  }
  if (lines.length === 1) return '';
  return `${lines.join('\n')}\n`;
}