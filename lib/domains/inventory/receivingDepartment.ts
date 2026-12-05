import { matchProduct } from '@/lib/domains/inventory/productMatching';
import type { DepartmentType } from '@/lib/types';

/** Departments a receiving clerk can assign. Matches the existing Department enum. */
export const RECEIVING_DEPARTMENTS = [
  'PRODUCE',
  'DAIRY',
  'BAKERY',
  'PANTRY',
  'DELI_KITCHEN',
  'GROCERY',
  'BEER_ALCOHOL',
] as const;

export type ReceivingDepartment = (typeof RECEIVING_DEPARTMENTS)[number];

type MissingReceivingDepartment = Exclude<DepartmentType, ReceivingDepartment>;
const _allReceivingDepartments: [MissingReceivingDepartment] extends [never] ? true : never = true;
void _allReceivingDepartments;

export const RECEIVING_DEPARTMENT_REQUIRED =
  'Pick a department for this line before this receipt can be saved.';

export type ReceivingDepartmentFieldError = {
  field: 'department';
  itemName: string;
  externalLogId?: string;
  message: string;
};

export function receivingDepartmentRequiredMessage(itemName: string): string {
  const name = itemName.trim() || 'this line';
  return `Pick a department for ${name} before this receipt can be saved.`;
}

/** Word-bounded so "sale", "swine", and "blueberry" do not match. */
export const BEER_ALCOHOL_PATTERN =
  /\b(?:beer|ale|lager|ipa|stout|pilsner|porter|cider|wine|brew|seltzer)\b/;

/** Grocery or pantry names that contain a beer word and stay out of Beer & Alcohol. */
export const BEER_ALCOHOL_EXCLUSION =
  /\b(?:ginger\s+ale|root\s+beer|cold\s+brew|wine\s+vinegar|cooking\s+wine)\b/;

const RULES: { department: ReceivingDepartment; pattern: RegExp }[] = [
  { department: 'BEER_ALCOHOL', pattern: BEER_ALCOHOL_PATTERN },
  { department: 'DAIRY', pattern: /dairy|cream|yogurt|yoghurt|milk|cheese|butter|kefir/ },
  { department: 'BAKERY', pattern: /bakery|bread|sourdough|loaf|baguette|pastry|croissant|muffin|bagel/ },
  { department: 'PANTRY', pattern: /pantry|vinegar|flour|sugar|rice|pasta|bean|canned|spice|cereal|\boil\b/ },
  { department: 'GROCERY', pattern: /grocery|detergent|paper towel|household|soap|tissue/ },
  {
    department: 'DELI_KITCHEN',
    pattern: /deli|kitchen|prepared|rotisserie|hummus|guacamole|sandwich|cold\s*cut/,
  },
  {
    department: 'PRODUCE',
    pattern:
      /produce|apple|banana|lemon|lime|pear|tomato|lettuce|onion|pepper|avocado|herb|cilantro|berr|grape|carrot|potato|fruit|vegetable|greens/,
  },
];

const DEPARTMENT_LABELS: Record<string, ReceivingDepartment> = {
  produce: 'PRODUCE',
  dairy: 'DAIRY',
  bakery: 'BAKERY',
  pantry: 'PANTRY',
  'deli / production': 'DELI_KITCHEN',
  'deli/production': 'DELI_KITCHEN',
  grocery: 'GROCERY',
  'beer & alcohol': 'BEER_ALCOHOL',
  'beer and alcohol': 'BEER_ALCOHOL',
};

export function receivingDepartment(value: unknown): ReceivingDepartment | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const compact = trimmed
    .toUpperCase()
    .replace(/&/g, 'AND')
    .replace(/[\s/]+/g, '_')
    .replace(/_+/g, '_');
  if (compact === 'BEER_AND_ALCOHOL') return 'BEER_ALCOHOL';
  if ((RECEIVING_DEPARTMENTS as readonly string[]).includes(compact)) {
    return compact as ReceivingDepartment;
  }
  return DEPARTMENT_LABELS[trimmed.toLowerCase()] ?? null;
}

function fromText(
  value: string | null | undefined,
  rules: readonly { department: ReceivingDepartment; pattern: RegExp }[] = RULES
): ReceivingDepartment | null {
  const text = value?.trim().toLowerCase() ?? '';
  if (!text) return null;
  for (const rule of rules) {
    if (rule.department === 'BEER_ALCOHOL' && BEER_ALCOHOL_EXCLUSION.test(text)) continue;
    if (rule.pattern.test(text)) return rule.department;
  }
  return null;
}

const SUPPLIER_CATEGORY_RULES = RULES.filter((rule) => rule.department !== 'BEER_ALCOHOL');

/**
 * Invoice-line or per-line department wins, then supplier and category, then the item name.
 * A receive-screen department is used only when those signals are silent.
 * An assumed department (the old unread-line placeholder) is not a choice.
 */
export function resolveReceivingDepartment(input: {
  itemName: string;
  explicitDepartment?: string | null;
  departmentAssumed?: boolean;
  supplier?: string | null;
  category?: string | null;
  screenDepartment?: string | null;
}): ReceivingDepartment | null {
  const explicit =
    input.departmentAssumed === true ? null : receivingDepartment(input.explicitDepartment);
  // A real pick wins. PRODUCE is the unread-line placeholder, so a name or
  // supplier signal can replace it. "Dairy Brewing" still does not pull a
  // non-beer line into beer, because supplier rules omit beer words.
  if (explicit && explicit !== 'PRODUCE') return explicit;
  const fromBeerName = fromText(input.itemName, RULES.filter((rule) => rule.department === 'BEER_ALCOHOL'));
  if (fromBeerName) return fromBeerName;
  const fromSupplier = fromText(input.supplier, SUPPLIER_CATEGORY_RULES) ?? fromText(input.category, SUPPLIER_CATEGORY_RULES);
  if (fromSupplier) return fromSupplier;
  const fromName = fromText(input.itemName, SUPPLIER_CATEGORY_RULES);
  if (fromName) return fromName;
  if (explicit) return explicit;
  return receivingDepartment(input.screenDepartment);
}

/**
 * Department for a new-supplier prefill. Item name, then supplier.
 * A receive-screen department is not a silent fallback. Null means the pill
 * should read "Pick department".
 */
export function inferLineDepartment(name: string, supplier?: string | null): ReceivingDepartment | null {
  return resolveReceivingDepartment({
    itemName: name,
    supplier: supplier ?? null,
  });
}

/** Lines that still have no department signal. A catalog match is not unclear. */
export function receivingDepartmentFieldErrors(
  lines: Array<{
    itemName: string;
    productId?: string | null;
    explicitDepartment?: string | null;
    departmentAssumed?: boolean;
    supplier?: string | null;
    category?: string | null;
    screenDepartment?: string | null;
    externalLogId?: string;
  }>,
  catalog: { id: string; name: string }[] = []
): ReceivingDepartmentFieldError[] {
  const errors: ReceivingDepartmentFieldError[] = [];
  for (const line of lines) {
    const resolved = resolveReceivingDepartment({
      itemName: line.itemName,
      explicitDepartment: line.explicitDepartment,
      departmentAssumed: line.departmentAssumed,
      supplier: line.supplier,
      category: line.category,
      screenDepartment: line.screenDepartment,
    });
    if (resolved) continue;
    const productId = line.productId?.trim();
    if (productId && catalog.some((row) => row.id === productId)) continue;
    if (matchProduct(line.itemName, catalog)) continue;
    errors.push({
      field: 'department',
      itemName: line.itemName.trim() || 'Line',
      ...(line.externalLogId ? { externalLogId: line.externalLogId } : {}),
      message: receivingDepartmentRequiredMessage(line.itemName),
    });
  }
  return errors;
}

/** Client check before save. An existing catalog id is already classified. */
export function receivingLineNeedsDepartmentPick(input: {
  itemName: string;
  productId?: string | null;
  explicitDepartment?: string | null;
  departmentAssumed?: boolean;
  supplier?: string | null;
  category?: string | null;
  screenDepartment?: string | null;
}): boolean {
  if (input.productId?.trim()) return false;
  return (
    resolveReceivingDepartment({
      itemName: input.itemName,
      explicitDepartment: input.explicitDepartment,
      departmentAssumed: input.departmentAssumed,
      supplier: input.supplier,
      category: input.category,
      screenDepartment: input.screenDepartment,
    }) === null
  );
}
