/** One ingredient the production-recipe picker can show. */
export type BomIngredientOption = {
  id: string;
  name: string;
  department: string;
  unitType: string;
  standardCost: number | null;
  retailPrice: number | null;
  /** Quantity at the department prep location, in the stock unit the BOM consumes. */
  prepOnHand: number;
  prepLocationName: string;
  /** Positive ledger on-hand or an open lot at the prep location. */
  inPrepStock: boolean;
  /** Saved line kept even though prep stock is 0. */
  zeroPrep: boolean;
  /** Catalog row is inactive. */
  inactive: boolean;
  /** Not in the prep-stock list; included only because a line already uses it. */
  filtered: boolean;
  /** Catalog prep/trim yield. Omitted callers treat this as 100. */
  yieldPct?: number;
};

export type BomLineSelection = {
  productId: string;
  resolvable: boolean;
};

/**
 * Build the picker options and the product each saved line must show.
 * A saved product that is missing from the stocked list is appended from `resolvedById`.
 * A line whose product cannot be resolved stays blank — it never falls back to the first option.
 */
export function mergeAndPreselectBomIngredients(input: {
  stockedOptions: readonly BomIngredientOption[];
  savedLines: readonly { productId: string }[];
  resolvedById: ReadonlyMap<string, BomIngredientOption>;
}): { options: BomIngredientOption[]; lines: BomLineSelection[] } {
  const options: BomIngredientOption[] = [];
  const seen = new Set<string>();
  const add = (option: BomIngredientOption) => {
    if (seen.has(option.id)) return;
    seen.add(option.id);
    options.push(option);
  };

  for (const option of input.stockedOptions) add(option);

  const lines = input.savedLines.map((line) => {
    const id = line.productId.trim();
    if (!id) return { productId: '', resolvable: false };

    const stocked = input.stockedOptions.find((option) => option.id === id);
    if (stocked) {
      add(stocked);
      return { productId: stocked.id, resolvable: true };
    }

    const resolved = input.resolvedById.get(id);
    if (!resolved || resolved.id !== id) {
      return { productId: '', resolvable: false };
    }
    add(resolved);
    return { productId: resolved.id, resolvable: true };
  });

  return { options, lines };
}

function formatPrepQty(qty: number): string {
  return String(Number(qty.toFixed(4)));
}

/** Staff-facing option label, including a zero-prep or inactive/filtered saved product. */
export function formatBomIngredientOptionLabel(option: BomIngredientOption): string {
  const stock =
    option.zeroPrep || !Number.isFinite(option.prepOnHand) || option.prepOnHand <= 0
      ? '0 in prep'
      : `${formatPrepQty(option.prepOnHand)} in ${option.prepLocationName}`;
  const marks = [
    option.inactive ? 'inactive' : null,
    option.filtered ? 'filtered' : null,
  ].filter((mark): mark is string => mark != null);
  const suffix = marks.length > 0 ? ` · ${marks.join(', ')}` : '';
  return `${option.name} · ${stock}${suffix}`;
}

export type StoredBomLine = {
  ingredientProductId: string;
  quantityRequired: number;
  unit: string;
  yieldPctOverride?: number | null;
};

export type SubmittedBomIngredient = {
  productId: string;
  quantity: number;
  unit: string;
  yieldPctOverride?: number | null;
};

export type PreservedBomLine = {
  ingredientProductId: string;
  allowVariance: boolean;
  notes: string | null;
  yieldPctOverride?: number | null;
};

/**
 * When a BOM is rewritten, keep notes and allowVariance on lines whose product
 * did not change. A new product gets the schema defaults.
 */
export function carryUnchangedBomFields<T extends { productId: string; yieldPctOverride?: number | null }>(
  existing: readonly PreservedBomLine[],
  submitted: readonly T[],
): Array<T & { allowVariance?: boolean; notes?: string | null }> {
  const byProduct = new Map(existing.map((line) => [line.ingredientProductId, line]));
  return submitted.map((item) => {
    const prior = byProduct.get(item.productId);
    if (!prior) return { ...item };
    return {
      ...item,
      allowVariance: prior.allowVariance,
      notes: prior.notes,
      ...(item.yieldPctOverride === undefined && prior.yieldPctOverride !== undefined
        ? { yieldPctOverride: prior.yieldPctOverride }
        : {}),
    };
  });
}

export type IngredientQuantityLine = {
  quantity: number | '';
};

export type IngredientLineIssue = {
  index: number;
  message: string;
};

/** Lines the save must keep on screen. Blank, zero, and invalid quantities are named, not dropped. */
export function ingredientLineQuantityIssues(
  lines: readonly IngredientQuantityLine[],
): IngredientLineIssue[] {
  const issues: IngredientLineIssue[] = [];
  for (const [index, line] of lines.entries()) {
    const quantity = line.quantity;
    const invalid =
      quantity === '' ||
      typeof quantity !== 'number' ||
      !Number.isFinite(quantity) ||
      quantity <= 0;
    if (!invalid) continue;
    issues.push({
      index,
      message: `Line ${index + 1} needs a quantity greater than zero.`,
    });
  }
  return issues;
}

/** True when a save would rewrite the same product, quantity, and unit on every line. */
export function bomLinesMatchSubmission(
  existing: readonly StoredBomLine[],
  submitted: readonly SubmittedBomIngredient[],
): boolean {
  if (existing.length !== submitted.length) return false;
  const byProduct = new Map<string, StoredBomLine>();
  for (const line of existing) {
    if (byProduct.has(line.ingredientProductId)) return false;
    byProduct.set(line.ingredientProductId, line);
  }
  const seen = new Set<string>();
  for (const item of submitted) {
    if (seen.has(item.productId)) return false;
    seen.add(item.productId);
    const line = byProduct.get(item.productId);
    if (!line) return false;
    if (line.unit !== item.unit) return false;
    if (line.quantityRequired !== item.quantity) return false;
    if (item.yieldPctOverride !== undefined) {
      const stored = line.yieldPctOverride ?? null;
      const submitted = item.yieldPctOverride ?? null;
      if (stored !== submitted) return false;
    }
  }
  return true;
}
