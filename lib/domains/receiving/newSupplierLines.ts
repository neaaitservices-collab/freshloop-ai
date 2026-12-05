import { inferLineDepartment } from '@/lib/domains/inventory/receivingDepartment';
import { isNonStockCreditLine } from '@/lib/domains/receiving/invoiceLineReview';

export interface NewSupplierPresetLine {
  product_id?: string | null;
  create_new?: boolean;
  line_name?: string | null;
  name?: string | null;
  printed_name?: string | null;
  pack?: number | null;
  case_pack_size?: number | null;
  unit_cost?: number | null;
  department?: string | null;
  department_assumed?: boolean;
  supplier?: string | null;
  /** Strong catalog hit: leave the line on pick-from-catalog. */
  catalog_pick?: boolean;
}

export type NewSupplierMatchCheck = 'pending' | 'none' | 'strong' | 'failed';

export interface NewSupplierSuggestion {
  /** Hint only. Callers must not assign this to the toggle. */
  suggestToggle: boolean;
}

/**
 * Whether to offer the New supplier toggle.
 * Never flips the toggle and never rewrites lines.
 */
export function suggestNewSupplier(input: {
  vendorName?: string | null;
  supplierKnown?: boolean;
}): NewSupplierSuggestion {
  if (input.supplierKnown === true) return { suggestToggle: false };
  return { suggestToggle: Boolean(input.vendorName?.trim()) };
}

function isFlagMap<T>(
  value: ReadonlyArray<T> | ReadonlyMap<number, T>
): value is ReadonlyMap<number, T> {
  return !Array.isArray(value);
}

function matchCheckAt(
  strongByLine: ReadonlyArray<boolean | NewSupplierMatchCheck> | ReadonlyMap<number, boolean | NewSupplierMatchCheck>,
  index: number
): NewSupplierMatchCheck {
  const value = isFlagMap(strongByLine) ? strongByLine.get(index) : strongByLine[index];
  if (value === true || value === 'strong') return 'strong';
  if (value === 'pending' || value === 'failed') return value;
  if (value === false || value === 'none') return 'none';
  return 'pending';
}

function lineName(line: NewSupplierPresetLine): string {
  return (line.line_name ?? line.name ?? line.printed_name ?? '').trim();
}

/**
 * New-supplier prefill. `enabled` false restores `baseline` when one was kept
 * from the moment the toggle turned on. Unmatched lines with no strong catalog
 * hit get create_new and editable name, pack, cost, and department.
 */
export function applyNewSupplierPreset<T extends NewSupplierPresetLine>(
  lines: readonly T[],
  strongByLine:
    | ReadonlyArray<boolean | NewSupplierMatchCheck>
    | ReadonlyMap<number, boolean | NewSupplierMatchCheck>,
  enabled = true,
  baseline?: readonly T[]
): Array<T & NewSupplierPresetLine> {
  if (!enabled) {
    return (baseline ?? lines).map((line) => ({ ...line }));
  }
  return lines.map((line, index) => {
    if (isNonStockCreditLine(line)) {
      return { ...line, create_new: false, catalog_pick: false };
    }
    const productId = line.product_id?.trim() ?? '';
    const check = matchCheckAt(strongByLine, index);
    if (productId || check !== 'none') {
      return {
        ...line,
        create_new: false,
        catalog_pick: true,
      };
    }
    const name = lineName(line);
    const department = inferLineDepartment(name, line.supplier);
    const pack = line.case_pack_size ?? line.pack ?? null;
    return {
      ...line,
      create_new: true,
      catalog_pick: false,
      line_name: name || line.line_name,
      name: name || line.name,
      pack,
      case_pack_size: pack,
      unit_cost: line.unit_cost ?? null,
      department: department ?? undefined,
      department_assumed: department == null,
    };
  });
}
