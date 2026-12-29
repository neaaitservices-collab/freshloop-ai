import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/domains/inventory/ledger';
import { getRecipeListBundle } from '@/lib/domains/manufacturing/recipeListRead';
import { requireRecipeEditor, requireRecipeReader } from '@/lib/auth/guardRoute';
import {
  RecipeEditorCatalogError,
  assertManufacturedOutputProductId,
  assertRecipePriceOverrideAllowed,
  restoreOutputCatalogForNonAdmin,
  snapshotOutputCatalogForNonAdmin,
} from '@/lib/domains/recipes/recipeEditorCatalogGuard';
import { authErrorResponse } from '@/lib/auth/http';
import { apiError, apiErrorFromUnknown } from '@/lib/domains/ai/apiError';
import { parseJsonBody } from '@/lib/security/parseJsonBody';
import { recipeCreateBodySchema } from '@/lib/security/schemas/recipes';
import { assertMutationRateLimit } from '@/lib/security/rateLimit';
import { invalidateInventoryCaches } from '@/lib/domains/inventory/inventoryCache';
import { UnitType, RecipeStatus } from '@prisma/client';
import {
  computeRecipeCatalogFields,
  findOrLinkRecipeOutputProduct,
  normalizeRecipeDepartment,
  RecipeDepartmentError,
} from '@/lib/domains/manufacturing/recipeCatalogProduct';
import {
  isUnknownIngredientForeignKey,
  UNKNOWN_INGREDIENT_MESSAGE,
} from '@/lib/domains/manufacturing/recipeIngredientError';
import { NO_STORE_HEADERS } from '@/lib/domains/http/noStoreHeaders';
import { apLineCostFromEpQty, resolveEffectiveYieldPct } from '@/lib/domains/manufacturing/yieldMath';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    await requireRecipeReader();

    const { recipes } = await getRecipeListBundle({ bypassCache: true });

    return NextResponse.json(
      {
        success: true,
        recipes,
      },
      { headers: NO_STORE_HEADERS }
    );
  } catch (error: unknown) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    return apiErrorFromUnknown(error, 'Could not fetch recipes.');
  }
}

export async function POST(req: NextRequest) {
  try {
    const actor = await requireRecipeEditor();
    const limited = assertMutationRateLimit(actor.id, 'recipe-create', 30);
    if (limited) return limited;

    const body = await parseJsonBody(req, recipeCreateBodySchema);
    assertRecipePriceOverrideAllowed(actor, body);
    await assertManufacturedOutputProductId(actor, body.outputProductId);
    const {
      name: trimmedName,
      department: rawDepartment,
      outputProductId,
      category,
      yieldPortions,
      packSize,
      splitFactor,
      portionSize,
      targetRetailPrice,
      targetMarginPct,
      instructions,
      outputUnit,
      laborHours,
      laborRate,
      packagingCostPerUnit,
      ingredients,
    } = body;

    const yieldQty = yieldPortions;
    const validIngredients = ingredients;
    const outputDepartment = normalizeRecipeDepartment(rawDepartment, category);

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

    const unitTypeEnum = (
      outputUnit && Object.values(UnitType).includes(outputUnit as UnitType)
        ? outputUnit
        : UnitType.TUB
    ) as UnitType;

    const laborHoursNum =
      laborHours !== undefined && laborHours >= 0 ? Number(laborHours.toFixed(2)) : 0;
    const laborRateNum =
      laborRate !== undefined && laborRate > 0 ? Number(laborRate.toFixed(2)) : null;
    const packagingNum =
      packagingCostPerUnit !== undefined && packagingCostPerUnit >= 0
        ? Number(packagingCostPerUnit.toFixed(4))
        : 0;

    const pricing = computeRecipeCatalogFields({
      yieldPortions: yieldQty,
      packSize,
      splitFactor,
      ingredientCost,
      laborHours: laborHoursNum,
      laborRatePerHour: laborRateNum ?? 17.6,
      packagingCostPerUnit: packagingNum,
      targetRetailPrice,
      targetMarginPct,
      fallbackRetailPrice: 6.99,
    });

    const catalogSnapshot = await snapshotOutputCatalogForNonAdmin(actor, {
      outputProductId,
      name: trimmedName,
    });

    const createdRecipe = await prisma.$transaction(async (tx) => {
      const outputProduct = await findOrLinkRecipeOutputProduct(tx, {
        outputProductId,
        name: trimmedName,
        department: outputDepartment,
        unitType: unitTypeEnum,
        receivePackSize: pricing.receivePackSize,
        splitFactor: pricing.splitFactor,
        casePackSize: pricing.casePackSize,
        unitCost: pricing.unitCost,
        retailPrice: pricing.retailPrice,
        targetMargin: pricing.targetMargin,
      });
      await restoreOutputCatalogForNonAdmin(tx, catalogSnapshot, outputProduct.id);

      return tx.recipe.create({
        data: {
          name: trimmedName,
          category: category ? String(category).trim() : 'Prepared Foods',
          outputProductId: outputProduct.id,
          yieldPortions: yieldQty,
          portionSize: portionSize ? String(portionSize).trim() : undefined,
          instructions: instructions ? String(instructions).trim() : '',
          targetRetailPrice: pricing.retailPrice,
          laborHours: laborHoursNum,
          laborRate: laborRateNum,
          packagingCostPerUnit: packagingNum,
          status: RecipeStatus.IN_KITCHEN,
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
                yieldPctOverride: item.yieldPctOverride ?? null,
              };
            }),
          },
        },
        include: {
          outputProduct: true,
          bomLines: {
            include: {
              ingredientProduct: true,
            },
          },
        },
      });
    });

    invalidateInventoryCaches();

    return NextResponse.json({
      success: true,
      recipe: createdRecipe,
      pricing: {
        unitCost: pricing.unitCost,
        suggestedPrice35: pricing.suggestedPrice35,
        suggestedPrice40: pricing.suggestedPrice40,
        retailPrice: pricing.retailPrice,
        receivePackSize: pricing.receivePackSize,
        splitFactor: pricing.splitFactor,
        casePackSize: pricing.casePackSize,
        department: outputDepartment,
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
    console.error('Failed to create custom recipe:', error);
    return apiErrorFromUnknown(error, 'Could not save recipe.');
  }
}
