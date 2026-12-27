import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { ManufacturingOperationStatus } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import { authErrorResponse } from '@/lib/auth/http';
import { AuthError, requireRoles } from '@/lib/auth/session';
import { MANUFACTURING_ROLES } from '@/lib/auth/permissions';
import {
  canCancelUnpostedProductionBatch,
  canExecuteProductionBatch,
  canPostProductionBatch,
  canVoidPostedProductionBatch,
} from '@/lib/auth/staffCapabilities';
import type { AuthSessionUser } from '@/lib/auth/staffSnapshot';
import { parseJsonBody } from '@/lib/security/parseJsonBody';
import { assertMutationRateLimit } from '@/lib/security/rateLimit';
import { apiErrorFromUnknown } from '@/lib/domains/ai/apiError';
import {
  ManufacturingOperationConflictError,
  ManufacturingRequestError,
  executeManufacturingBatch,
} from '@/lib/domains/manufacturing/executeBatch';
import { InventoryLedgerError } from '@/lib/domains/inventory/ledger';
import {
  ProductionBatchStateError,
  confirmProductionBatch,
  startProductionBatch,
  voidProductionBatch,
} from '@/lib/domains/manufacturing/productionBatchLifecycle';
import { manufacturingBatchPostActionSchema } from '@/lib/security/schemas/manufacturing';
import { optionalSafeText, productIdSchema } from '@/lib/security/schemas/common';
import { ReceiveUnitMismatchError } from '@/lib/domains/receiving/receiveUnitMath';
import { getOperationalStoreForRequest } from '@/lib/domains/stores/operationalStoreScope';
import { operationalStoreWhere } from '@/lib/domains/stores/operationalStorePredicate';

const lifecycleBodySchema = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('start'),
      operation_id: z.string().uuid(),
      recipe_id: z.string().trim().min(1).max(128),
    })
    .strict(),
  z
    .object({
      action: z.literal('confirm'),
      operation_id: z.string().uuid(),
      recipe_id: z.string().trim().min(1).max(128),
      batch_output: z.number().finite().positive().max(100_000),
      ingredient_overrides: z
        .array(
          z
            .object({
              ingredient_product_id: productIdSchema,
              actual_qty_used: z.number().finite().min(0).max(1_000_000),
            })
            .strict()
        )
        .max(200)
        .optional(),
      notes: optionalSafeText(2000),
    })
    .strict(),
  z
    .object({
      action: z.literal('void'),
      operation_id: z.string().uuid(),
    })
    .strict(),
  manufacturingBatchPostActionSchema,
]);

export async function GET() {
  try {
    await requireRoles(MANUFACTURING_ROLES);
    const scope = await getOperationalStoreForRequest();
    const storeWhere = operationalStoreWhere(scope.multiStore ? scope : undefined);
    const rows = await prisma.manufacturingOperation.findMany({
      where: {
        ...(storeWhere ?? {}),
        status: {
          in: [
            ManufacturingOperationStatus.draft,
            ManufacturingOperationStatus.confirmed,
            ManufacturingOperationStatus.posted,
          ],
        },
      },
      orderBy: { createdAt: 'desc' },
      take: 30,
      select: {
        id: true,
        batchReferenceId: true,
        status: true,
        recipeId: true,
        outputProductId: true,
        outputQtyCases: true,
        totalCost: true,
        createdAt: true,
        recipe: { select: { name: true } },
        outputProduct: { select: { name: true } },
      },
    });
    return NextResponse.json({ success: true, batches: rows });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    return apiErrorFromUnknown(error, 'Production batches could not be loaded.');
  }
}

function actorSubject(actor: AuthSessionUser) {
  return { role: actor.role, extraRoles: actor.extraRoles ?? [] };
}

function forbidBatch(message: string): never {
  throw new AuthError(message, 403);
}

export async function POST(req: NextRequest) {
  try {
    const actor = await requireRoles(MANUFACTURING_ROLES);
    const limited = assertMutationRateLimit(actor.id, 'manufacturing-batch-lifecycle', 25);
    if (limited) return limited;

    const body = await parseJsonBody(req, lifecycleBodySchema);
    const subject = actorSubject(actor);
    if (body.action === 'start') {
      if (!canExecuteProductionBatch(actor.role, subject)) {
        forbidBatch('Your role cannot start production batches.');
      }
      const started = await startProductionBatch({
        operationId: body.operation_id,
        recipeId: body.recipe_id,
        staffId: actor.id,
      });
      return NextResponse.json({ success: true, batch: started });
    }
    if (body.action === 'confirm') {
      if (!canExecuteProductionBatch(actor.role, subject)) {
        forbidBatch('Your role cannot confirm production batches.');
      }
      const confirmed = await confirmProductionBatch({
        operationId: body.operation_id,
        staffId: actor.id,
        payload: {
          recipe_id: body.recipe_id,
          batch_output: body.batch_output,
          ingredient_overrides: body.ingredient_overrides,
          notes: body.notes,
        },
      });
      return NextResponse.json({ success: true, batch: confirmed });
    }
    if (body.action === 'void') {
      const peek = await prisma.manufacturingOperation.findUnique({
        where: { id: body.operation_id },
        select: { status: true },
      });
      if (!peek) {
        return NextResponse.json({ success: false, error: 'Production batch was not found.' }, { status: 404 });
      }
      const isPosted = peek.status === 'posted';
      const mayVoid = isPosted
        ? canVoidPostedProductionBatch(actor.role, subject)
        : canCancelUnpostedProductionBatch(actor.role, subject);
      if (!mayVoid) {
        forbidBatch(
          isPosted
            ? 'Your role cannot void posted production batches.'
            : 'Your role cannot cancel production batches.'
        );
      }
      await voidProductionBatch(body.operation_id, actor.id);
      return NextResponse.json({ success: true });
    }

    const recipeId = body.recipe_id;
    const batchOutput = body.batch_output;
    if ((recipeId === undefined) !== (batchOutput === undefined)) {
      throw new ManufacturingRequestError(
        'Send both recipe_id and batch_output, or only the operation id.',
        'PARTIAL_BATCH_PAYLOAD',
        400
      );
    }
    if (!canPostProductionBatch(actor.role, subject)) {
      return NextResponse.json(
        { success: false, error: 'Your role cannot post batches to the ledger.' },
        { status: 403 }
      );
    }
    const outcome = await executeManufacturingBatch(
      recipeId !== undefined && batchOutput !== undefined
        ? {
            operationId: body.operation_id,
            staffId: actor.id,
            staffRole: actor.role,
            recipeId,
            batchOutput,
            ingredientOverrides: body.ingredient_overrides,
            enforceStockCheck: body.enforce_stock_check,
            notes: body.notes,
          }
        : {
            operationId: body.operation_id,
            staffId: actor.id,
            staffRole: actor.role,
          }
    );
    return NextResponse.json({
      ...outcome.result,
      idempotent: outcome.idempotent,
      ...(outcome.expiredLotWarnings?.length
        ? { expiredLotWarnings: outcome.expiredLotWarnings }
        : {}),
    });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    if (
      error instanceof ManufacturingOperationConflictError ||
      error instanceof ProductionBatchStateError
    ) {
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
    return apiErrorFromUnknown(error, 'Production batch action failed.');
  }
}