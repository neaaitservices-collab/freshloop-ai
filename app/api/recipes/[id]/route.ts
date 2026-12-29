import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/domains/inventory/ledger';
import { invalidateInventoryCaches } from '@/lib/domains/inventory/inventoryCache';
import { requireRecipeEditor } from '@/lib/auth/guardRoute';
import {
  RecipeEditorCatalogError,
  actorMayOverrideRecipePrice,
  assertManufacturedOutputProductId,
  assertRecipePriceOverrideAllowed,
  restoreOutputCatalogForNonAdmin,
  snapshotOutputCatalogForNonAdmin,
} from '@/lib/domains/recipes/recipeEditorCatalogGuard';
import { authErrorResponse } from '@/lib/auth/http';
import { apiError, apiErrorFromUnknown } from '@/lib/domains/ai/apiError';
import { parseJsonBody } from '@/lib/security/parseJsonBody';
import { recipeIdParamSchema, recipeUpdateBodySchema } from '@/lib/security/schemas/recipes';
import { assertMutationRateLimit } from '@/lib/security/rateLimit';
import {
  computeRecipeCatalogFields,
  findOrLinkRecipeOutputProduct,
  normalizeRecipeDepartment,
  RecipeDepartmentError,
} from '@/lib/domains/manufacturing/recipeCatalogProduct';
import { UnitType } from '@prisma/client';
import { bomLinesMatchSubmission, carryUnchangedBomFields } from '@/lib/domains/manufacturing/bomIngredientOptions';
import { apLineCostFromEpQty, resolveEffectiveYieldPct } from '@/lib/domains/manufacturing/yieldMath';
import {
  isUnknownIngredientForeignKey,
  UNKNOWN_INGREDIENT_MESSAGE,
} from '@/lib/domains/manufacturing/recipeIngredientError';

export const dynamic = 'force-dynamic';

type RouteContext = { params: Promise<{ id: string }> };

export async function PATCH(req: NextRequest, context: RouteContext) {
  try {
    const actor = await requireRecipeEditor();
    const limited = assertMutationRateLimit(actor.id, 'recipe-update', 40);
    if (limited) return limited;

    const { id: rawId } = await context.params;
    const id = recipeIdParamSchema.parse(rawId);
    const body = await parseJsonBody(req, recipeUpdateBodySchema);
    assertRecipePriceOverrideAllowed(actor, body);

    const existing = await prisma.recipe.findUnique({
      where: { id },
      include: { outputProduct: true },
    });
    if (!existing) {
      return NextResponse.json({ success: false, error: 'Recipe not found.' }, { status: 404 });
    }
    await assertManufacturedOutputProductId(actor, existing.outputProductId);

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
      select: { id: true, unitType: true, standardCost: true, yieldPct: true },
    });
    const ingredientById = new Map(
      ingredientProducts.map((p) => [p.id, p] as const)
    );

    const ingredientCost = validIngredients.reduce((sum, item) => {
      const prod = ingredientById.get(item.productId);
      const cost = prod?.standardCost && prod.standardCost > 0 ? prod.standardCost : 0;
      return (
        sum +
        apLineCostFromEpQty({
          epQty: item.quantity,
          apUnitCost: cost,
          yieldPct: resolveEffectiveYieldPct({
            catalogYieldPct: prod?.yieldPct,
            lineYieldPctOverride: item.yieldPctOverride,
          }),
        })
      );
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

    const submittedIngredients = validIngredients.map((item) => {
      const parsedUnit =
        item.unit && Object.values(UnitType).includes(item.unit as UnitType)
          ? (item.unit as UnitType)
          : ingredientById.get(item.productId)?.unitType ?? UnitType.UNIT;
      return {
        productId: item.productId,
        quantity: item.quantity,
        unit: parsedUnit,
        yieldPctOverride: item.yieldPctOverride,
      };
    });

    const catalogSnapshot = await snapshotOutputCatalogForNonAdmin(actor, {
      outputProductId: existing.outputProductId,
      name: trimmedName,
    });

    const updated = await prisma.$transaction(async (tx) => {
      const outputProduct = await findOrLinkRecipeOutputProduct(tx, {
        outputProductId: existing.outputProductId,
        name: trimmedName,
        department: nextDepartment,
        unitType: unitTypeEnum,
        receivePackSize: pricing.receivePackSize,
        splitFactor: pricing.splitFactor,
        casePackSize: pricing.casePackSize,
        unitCost: pricing.unitCost,
        retailPrice: pricing.retailPrice,
        targetMargin: pricing.targetMargin,
      });
      await restoreOutputCatalogForNonAdmin(tx, catalogSnapshot, outputProduct.id);

      const existingBom = await tx.recipeBOM.findMany({
        where: { recipeId: id },
        select: {
          ingredientProductId: true,
          quantityRequired: true,
          unit: true,
          allowVariance: true,
          notes: true,
          yieldPctOverride: true,
        },
      });
      const keepExistingBom = bomLinesMatchSubmission(existingBom, submittedIngredients);
      const rewrittenLines = carryUnchangedBomFields(existingBom, submittedIngredients);
      if (!keepExistingBom) {
        await tx.recipeBOM.deleteMany({ where: { recipeId: id } });
      }

      return tx.recipe.update({
        where: { id },
        data: {
          name: trimmedName,
          outputProductId: outputProduct.id,
          category: category ? String(category).trim() : existing.category,
          yieldPortions: yieldQty,
          instructions: instructions != null ? String(instructions).trim() : existing.instructions,
          targetRetailPrice: actorMayOverrideRecipePrice(actor)
            ? pricing.retailPrice
            : existing.targetRetailPrice,
          laborHours: laborHoursNum,
          laborRate: laborRateNum,
          packagingCostPerUnit: packagingNum,
          ...(keepExistingBom
            ? {}
            : {
                bomLines: {
                  create: rewrittenLines.map((item) => ({
                    ingredientProductId: item.productId,
                    quantityRequired: item.quantity,
                    unit: item.unit,
                    yieldPctOverride: item.yieldPctOverride ?? null,
                    ...(item.allowVariance !== undefined ? { allowVariance: item.allowVariance } : {}),
                    ...(item.notes !== undefined ? { notes: item.notes } : {}),
                  })),
                },
              }),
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
    if (error instanceof RecipeEditorCatalogError) {
      return apiError(error.message, error.statusCode);
    }
    if (isUnknownIngredientForeignKey(error)) {
      return apiError(UNKNOWN_INGREDIENT_MESSAGE, 400);
    }
    console.error('Failed to update recipe:', error);
    return apiErrorFromUnknown(error, 'Could not update recipe.');
  }
}
