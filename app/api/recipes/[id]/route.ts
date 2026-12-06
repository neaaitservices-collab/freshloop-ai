import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/domains/inventory/ledger';
import { invalidateInventoryCaches } from '@/lib/domains/inventory/inventoryCache';
import { requireKitchenStaff } from '@/lib/auth/guardRoute';
import { authErrorResponse } from '@/lib/auth/http';
import { apiError, apiErrorFromUnknown } from '@/lib/domains/ai/apiError';
import { parseJsonBody } from '@/lib/security/parseJsonBody';
import { recipeIdParamSchema, recipeUpdateBodySchema } from '@/lib/security/schemas/recipes';
import { assertMutationRateLimit } from '@/lib/security/rateLimit';
import { departmentIdColumns } from '@/lib/domains/catalog/departmentRef';
import { loadDepartmentCodeMap } from '@/lib/domains/catalog/departmentRefStore';
import {
  computeRecipeCatalogFields,
  normalizeRecipeDepartment,
  RecipeDepartmentError,
} from '@/lib/domains/manufacturing/recipeCatalogProduct';
import { UnitType } from '@prisma/client';

export const dynamic = 'force-dynamic';

type RouteContext = { params: Promise<{ id: string }> };

export async function PATCH(req: NextRequest, context: RouteContext) {
  try {
    const actor = await requireKitchenStaff();
    const limited = assertMutationRateLimit(actor.id, 'recipe-update', 40);
    if (limited) return limited;

    const { id: rawId } = await context.params;
    const id = recipeIdParamSchema.parse(rawId);
    const body = await parseJsonBody(req, recipeUpdateBodySchema);

    const existing = await prisma.recipe.findUnique({
      where: { id },
      include: { outputProduct: true },
    });
    if (!existing) {
      return NextResponse.json({ success: false, error: 'Recipe not found.' }, { status: 404 });
    }

    const {
      name: trimmedName,
      department: rawDepartment,
      category,
      yieldPortions,
      packSize,
      splitFactor,
      outputUnit,
      targetRetailPrice,
      targetMarginPct,
      instructions,
      laborHours,
      laborRate,
      packagingCostPerUnit,
      ingredients: validIngredients,
    } = body;

    const yieldQty = yieldPortions;
    const nextDepartment =
      rawDepartment !== undefined && rawDepartment.trim() !== ''
        ? normalizeRecipeDepartment(rawDepartment, category ?? existing.category)
        : existing.outputProduct.department;

    const ingredientProducts = await prisma.product.findMany({
      where: { id: { in: validIngredients.map((i) => i.productId) } },
      select: { id: true, unitType: true, standardCost: true },
    });
    const ingredientById = new Map(
      ingredientProducts.map((p) => [p.id, p] as const)
    );

    const ingredientCost = validIngredients.reduce((sum, item) => {
      const prod = ingredientById.get(item.productId);
      const cost = prod?.standardCost && prod.standardCost > 0 ? prod.standardCost : 0;
      return sum + cost * item.quantity;
    }, 0);

    const laborHoursNum =
      laborHours !== undefined && laborHours >= 0
        ? Number(laborHours.toFixed(2))
        : existing.laborHours;
    const laborRateNum =
      laborRate !== undefined && laborRate > 0 ? Number(laborRate.toFixed(2)) : existing.laborRate;
    const packagingNum =
      packagingCostPerUnit !== undefined && packagingCostPerUnit >= 0
        ? Number(packagingCostPerUnit.toFixed(4))
        : existing.packagingCostPerUnit;

    const unitTypeEnum = (
      outputUnit && Object.values(UnitType).includes(outputUnit as UnitType)
        ? outputUnit
        : existing.outputProduct.unitType
    ) as UnitType;

    const pricing = computeRecipeCatalogFields({
      yieldPortions: yieldQty,
      packSize: packSize ?? existing.outputProduct.receivePackSize ?? yieldQty,
      splitFactor: splitFactor ?? existing.outputProduct.splitFactor ?? 1,
      ingredientCost,
      laborHours: laborHoursNum,
      laborRatePerHour: laborRateNum ?? 17.6,
      packagingCostPerUnit: packagingNum,
      targetRetailPrice:
        targetRetailPrice !== undefined && targetRetailPrice > 0
          ? targetRetailPrice
          : existing.targetRetailPrice,
      targetMarginPct,
      fallbackRetailPrice: existing.targetRetailPrice,
    });

    const updated = await prisma.$transaction(async (tx) => {
      const departmentIds = await loadDepartmentCodeMap(tx);
      await tx.product.update({
        where: { id: existing.outputProductId },
        data: {
          name: trimmedName,
          department: nextDepartment,
          ...departmentIdColumns(nextDepartment, departmentIds),
          unitType: unitTypeEnum,
          receivePackSize: pricing.receivePackSize,
          splitFactor: pricing.splitFactor,
          casePackSize: pricing.casePackSize,
          ...(pricing.unitCost > 0 ? { standardCost: Number(pricing.unitCost.toFixed(4)) } : {}),
          retailPrice: pricing.retailPrice,
          regularRetailPrice: pricing.retailPrice,
          targetMargin: pricing.targetMargin,
          isManufactured: true,
          catalogActive: true,
        },
      });

      await tx.recipeBOM.deleteMany({ where: { recipeId: id } });

      return tx.recipe.update({
        where: { id },
        data: {
          name: trimmedName,
          category: category ? String(category).trim() : existing.category,
          yieldPortions: yieldQty,
          instructions: instructions != null ? String(instructions).trim() : existing.instructions,
          targetRetailPrice: pricing.retailPrice,
          laborHours: laborHoursNum,
          laborRate: laborRateNum,
          packagingCostPerUnit: packagingNum,
          bomLines: {
            create: validIngredients.map((item) => {
              const parsedUnit =
                item.unit && Object.values(UnitType).includes(item.unit as UnitType)
                  ? (item.unit as UnitType)
                  : ingredientById.get(item.productId)?.unitType ?? UnitType.UNIT;
              return {
                ingredientProductId: item.productId,
                quantityRequired: item.quantity,
                unit: parsedUnit,
              };
            }),
          },
        },
        include: {
          outputProduct: true,
          bomLines: { include: { ingredientProduct: true } },
        },
      });
    });

    invalidateInventoryCaches();

    return NextResponse.json({
      success: true,
      recipe: updated,
      pricing: {
        unitCost: pricing.unitCost,
        suggestedPrice35: pricing.suggestedPrice35,
        suggestedPrice40: pricing.suggestedPrice40,
        retailPrice: pricing.retailPrice,
        receivePackSize: pricing.receivePackSize,
        splitFactor: pricing.splitFactor,
        casePackSize: pricing.casePackSize,
        department: nextDepartment,
      },
    });
  } catch (error: unknown) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    if (error instanceof RecipeDepartmentError) {
      return apiError(error.message, error.statusCode);
    }
    console.error('Failed to update recipe:', error);
    return apiErrorFromUnknown(error, 'Could not update recipe.');
  }
}
