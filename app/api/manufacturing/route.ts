import { NextRequest, NextResponse } from 'next/server';
import { InventoryLedgerError } from '@/lib/domains/inventory/ledger';
import { apiErrorFromUnknown } from '@/lib/domains/ai/apiError';
import { authErrorResponse } from '@/lib/auth/http';
import { requireRoles } from '@/lib/auth/session';
import { canStartOrConfirmProductionBatch } from '@/lib/auth/productionBatchAccess';
import { MANUFACTURING_ROLES } from '@/lib/auth/permissions';
import { parseJsonBody } from '@/lib/security/parseJsonBody';
import { manufacturingPostBodySchema } from '@/lib/security/schemas/manufacturing';
import { assertMutationRateLimit } from '@/lib/security/rateLimit';
import { buildManufacturingRecipeCatalog } from '@/lib/domains/manufacturing/buildCatalog';
import {
  ManufacturingOperationConflictError,
  ManufacturingRequestError,
  executeManufacturingBatch,
} from '@/lib/domains/manufacturing/executeBatch';
import { ReceiveUnitMismatchError } from '@/lib/domains/receiving/receiveUnitMath';
import { NO_STORE_HEADERS } from '@/lib/domains/http/noStoreHeaders';

export async function GET() {
  try {
    await requireRoles(MANUFACTURING_ROLES);
    const recipes = await buildManufacturingRecipeCatalog({ bypassCache: true });
    const readOnly = recipes.some((recipe) => recipe.fallback === true || recipe.readOnly === true);
    return NextResponse.json(
      { success: true, recipes, fallback: readOnly, readOnly },
      { headers: NO_STORE_HEADERS }
    );
  } catch (error: unknown) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    return apiErrorFromUnknown(error, 'Could not load recipe catalog.');
  }
}

export async function POST(req: NextRequest) {
  try {
    const actor = await requireRoles(MANUFACTURING_ROLES);
    const limited = assertMutationRateLimit(actor.id, 'manufacturing-batch', 15);
    if (limited) return limited;
    if (!canStartOrConfirmProductionBatch({ role: actor.role, extraRoles: actor.extraRoles ?? [] })) {
      return NextResponse.json(
        { success: false, error: 'Your role cannot post batches to the ledger.' },
        { status: 403 }
      );
    }

    const parsed = await parseJsonBody(req, manufacturingPostBodySchema);
    const outcome = await executeManufacturingBatch({
      operationId: parsed.operation_id,
      staffId: actor.id,
      staffRole: actor.role,
      recipeId: parsed.recipe_id,
      batchOutput: parsed.batch_output,
      ingredientOverrides: parsed.ingredient_overrides,
      enforceStockCheck: parsed.enforce_stock_check,
      notes: parsed.notes,
    });

    return NextResponse.json({
      ...outcome.result,
      idempotent: outcome.idempotent,
      ...(outcome.expiredLotWarnings?.length
        ? { expiredLotWarnings: outcome.expiredLotWarnings }
        : {}),
    });
  } catch (error: unknown) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    if (error instanceof ManufacturingOperationConflictError) {
      return NextResponse.json(
        { success: false, code: error.code, error: error.message },
        { status: error.statusCode }
      );
    }
    if (error instanceof ManufacturingRequestError || error instanceof InventoryLedgerError) {
      return NextResponse.json(
        { success: false, code: error.code, error: error.message },
        { status: error.statusCode }
      );
    }
    if (error instanceof ReceiveUnitMismatchError) {
      return NextResponse.json(
        {
          success: false,
          code: 'RECEIVE_UNIT_MISMATCH',
          error: `${error.message} Check this recipe's ingredient units.`,
        },
        { status: 400 }
      );
    }
    return apiErrorFromUnknown(error, 'Failed to execute production recipe manufacturing batch.');
  }
}
