import { Department, UnitType, type Prisma } from '@prisma/client';
import { departmentIdColumns } from '@/lib/domains/catalog/departmentRef';
import { loadDepartmentCodeMap } from '@/lib/domains/catalog/departmentRefStore';

export {
  RecipeDepartmentError,
  computeRecipeCatalogFields,
  inferDepartmentFromRecipeCategory,
  normalizeRecipeDepartment,
  suggestRecipeRetailPrices,
  type RecipeCatalogPricingInput,
  type RecipeCatalogPricingResult,
} from '@/lib/domains/manufacturing/recipeDepartmentPricing';

function normalizeProductNameKey(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

export interface LinkRecipeOutputProductInput {
  outputProductId?: string | null;
  name: string;
  department: Department;
  unitType: UnitType;
  receivePackSize: number;
  splitFactor: number;
  casePackSize: number;
  unitCost: number;
  retailPrice: number;
  targetMargin: number;
}

/**
 * Idempotently links or creates the finished catalog `Product` for a recipe in its
 * normalized catalog department. Reuses an existing manufactured SKU with the same
 * normalized name (or explicit `outputProductId`) so no duplicate SKUs are created.
 */
export async function findOrLinkRecipeOutputProduct(
  tx: Prisma.TransactionClient,
  input: LinkRecipeOutputProductInput
): Promise<{ id: string; name: string; department: Department; created: boolean }> {
  const trimmedName = input.name.trim();
  const departmentIds = await loadDepartmentCodeMap(tx);
  const deptColumns = departmentIdColumns(input.department, departmentIds);

  const syncData = {
    name: trimmedName,
    department: input.department,
    ...deptColumns,
    unitType: input.unitType,
    receivePackSize: input.receivePackSize,
    splitFactor: input.splitFactor,
    casePackSize: input.casePackSize,
    ...(input.unitCost > 0 ? { standardCost: Number(input.unitCost.toFixed(4)) } : {}),
    retailPrice: input.retailPrice,
    regularRetailPrice: input.retailPrice,
    targetMargin: input.targetMargin,
    isManufactured: true,
    catalogActive: true,
  };

  if (input.outputProductId?.trim()) {
    const existingById = await tx.product.findUnique({
      where: { id: input.outputProductId.trim() },
      select: { id: true },
    });
    if (existingById) {
      const updated = await tx.product.update({
        where: { id: existingById.id },
        data: syncData,
        select: { id: true, name: true, department: true },
      });
      return { ...updated, created: false };
    }
  }

  const normalizedKey = normalizeProductNameKey(trimmedName);
  const existingManufactured = await tx.product.findMany({
    where: { isManufactured: true },
    select: { id: true, name: true },
  });
  const matched = existingManufactured.find(
    (p) => normalizeProductNameKey(p.name) === normalizedKey
  );

  if (matched) {
    const updated = await tx.product.update({
      where: { id: matched.id },
      data: syncData,
      select: { id: true, name: true, department: true },
    });
    return { ...updated, created: false };
  }

  const created = await tx.product.create({
    data: {
      ...syncData,
      supplier: 'In-House Production',
      shelfLifeDays: 3,
      standardCost: input.unitCost > 0 ? Number(input.unitCost.toFixed(4)) : null,
    },
    select: { id: true, name: true, department: true },
  });
  return { ...created, created: true };
}
