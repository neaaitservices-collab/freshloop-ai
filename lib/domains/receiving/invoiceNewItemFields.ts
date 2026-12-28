import { calculateRetailPriceByMargin } from '@/lib/utils/units';
import { receivingDepartmentCode } from '@/lib/domains/inventory/receivingDepartment';

/** Compact pack-unit chips on the inline new-item card. */
export const NEW_ITEM_PACK_UNITS = ['EA', 'LB', 'KG', 'CS', 'L', 'ML', 'G'] as const;
export type NewItemPackUnit = (typeof NEW_ITEM_PACK_UNITS)[number];

const PACK_UNIT_TO_MEASURE: Record<NewItemPackUnit, string> = {
  EA: 'each',
  LB: 'lb',
  KG: 'kg',
  CS: 'case',
  L: 'L',
  ML: 'ml',
  G: 'g',
};

const MEASURE_TO_PACK_UNIT: Record<string, NewItemPackUnit> = {
  each: 'EA',
  ea: 'EA',
  unit: 'EA',
  units: 'EA',
  lb: 'LB',
  lbs: 'LB',
  kg: 'KG',
  case: 'CS',
  cases: 'CS',
  cs: 'CS',
  l: 'L',
  ml: 'ML',
  g: 'G',
};

export function isNewItemPackUnit(value: string | null | undefined): value is NewItemPackUnit {
  return NEW_ITEM_PACK_UNITS.some((unit) => unit === value);
}

/** Map a clerk chip onto Product.packMeasureUnit / retailUnit. */
export function packMeasureUnitFromChoice(value: string | null | undefined): string {
  const raw = value?.trim() ?? '';
  if (!raw) return 'each';
  if (isNewItemPackUnit(raw)) return PACK_UNIT_TO_MEASURE[raw];
  const mapped = MEASURE_TO_PACK_UNIT[raw.toLowerCase()];
  return mapped ? PACK_UNIT_TO_MEASURE[mapped] : raw;
}

/** Restore the compact chip from a stored Product pack measure. */
export function packUnitChoiceFromMeasure(value: string | null | undefined): NewItemPackUnit {
  const raw = value?.trim() ?? '';
  if (isNewItemPackUnit(raw)) return raw;
  return MEASURE_TO_PACK_UNIT[raw.toLowerCase()] ?? 'EA';
}

export function newItemMarginHint(unitCost: number | null | undefined): string | null {
  if (typeof unitCost !== 'number' || !Number.isFinite(unitCost) || unitCost <= 0) return null;
  const at35 = calculateRetailPriceByMargin(unitCost, 35).retailPrice;
  const at40 = calculateRetailPriceByMargin(unitCost, 40).retailPrice;
  return `35% $${at35.toFixed(2)} · 40% $${at40.toFixed(2)}`;
}

export interface NewItemFieldFacts {
  name?: string | null;
  department?: string | null;
  departmentAssumed?: boolean;
  unitCost?: number | null;
  createNew?: boolean;
  credited?: boolean;
  notStocked?: boolean;
}

/** Only a clerk pick is saved. An assumed department stays off the resolution. */
export function clerkDepartmentForCreateNew(
  department: string | null | undefined,
  departmentAssumed: boolean | undefined
): string | undefined {
  if (departmentAssumed === true) return undefined;
  const code = department?.trim() ?? '';
  return code || undefined;
}

/** Required gaps on a create-new line. Shelf price and shelf life stay optional. */
export function newItemMissingFields(
  line: NewItemFieldFacts,
  knownDepartmentCodes?: ReadonlySet<string>
): string[] {
  if (line.createNew !== true || line.credited === true || line.notStocked === true) return [];
  const missing: string[] = [];
  if (!line.name?.trim()) missing.push('item name');
  const department = receivingDepartmentCode(line.department, knownDepartmentCodes);
  if (!department || line.departmentAssumed === true) missing.push('department');
  if (!(typeof line.unitCost === 'number' && Number.isFinite(line.unitCost) && line.unitCost > 0)) {
    missing.push('unit cost');
  }
  return missing;
}

export function reviewReadyStatus(counts: { matched: number; created: number }): string {
  const matched = `${counts.matched} matched`;
  const created =
    counts.created === 1 ? '1 new item will be added to catalog' : `${counts.created} new items will be added to catalog`;
  if (counts.created <= 0) return `Ready: ${matched}`;
  return `Ready: ${matched} · ${created}`;
}

export function reviewBlockedStatus(blockers: readonly string[]): string {
  const unique = [...new Set(blockers.map((row) => row.trim()).filter(Boolean))];
  if (unique.length === 0) return 'Add or select a supplier to confirm';
  return unique.join(' · ');
}
