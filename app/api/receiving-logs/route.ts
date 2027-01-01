import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { listReceivingDeliveryLogs } from '@/lib/domains/receiving/receivingDeliveries';
import { getOperationalStoreForRequest } from '@/lib/domains/stores/operationalStoreScope';
import { InventoryLedgerError } from '@/lib/domains/inventory/ledger';
import {
  assertReceivingDepartmentsChosen,
  buildSavedPackRecord,
  postReceivingLogToInventory,
  receivingLineHttpStatus,
  receivingValidationHttpStatus,
  receivingCaseCostAndRetailError,
  validateReceivingLogPostInput,
} from '@/lib/domains/receiving/receivingLogPost';
import { getSupplierNameById } from '@/lib/domains/suppliers/suppliers';
import { handleApiRouteError } from '@/lib/domains/ai/apiError';
import { authErrorResponse } from '@/lib/auth/http';
import { requireReceivingPostStaff, requireReceivingStaff } from '@/lib/auth/guardRoute';
import { hasAnyRole } from '@/lib/auth/effectiveRoles';
import { canPostReceiving } from '@/lib/utils/roles';
import { sampleReceivingRejection } from '@/lib/domains/receiving/sampleReceivingGuard';
import {
  isInvoiceOcrReceiveRequest,
  receiveAcceptedInvoiceOcr,
} from '@/lib/domains/receiving/invoiceOcrReceive';
import { parseJsonBody } from '@/lib/security/parseJsonBody';
import { assertHotPathRateLimit } from '@/lib/security/rateLimit';

export const dynamic = 'force-dynamic';

const receivingLogRequestSchema = z.record(z.string(), z.unknown());

export async function GET() {
  try {
    await requireReceivingStaff();
    const scope = await getOperationalStoreForRequest();
    const result = await listReceivingDeliveryLogs(
      undefined,
      scope.multiStore ? scope : undefined
    );
    return NextResponse.json(result);
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    return handleApiRouteError('GET /api/receiving-logs', error, 'Receiving logs could not be loaded.');
  }
}

export async function POST(req: NextRequest) {
  try {
    const actor = await requireReceivingPostStaff();
    const limited = assertHotPathRateLimit(actor.id, 'receivingPost');
    if (limited) return limited;

    const body = await parseJsonBody(req, receivingLogRequestSchema);

    if (isInvoiceOcrReceiveRequest(body)) {
      const outcome = await receiveAcceptedInvoiceOcr({
        actorId: actor.id,
        actorIsManager: canPostReceiving(actor.role) || hasAnyRole(actor, ['ADMIN', 'STORE_MANAGER', 'INVENTORY_MANAGER']),
        body,
      });
      if (!outcome.ok) {
        const details =
          outcome.details && typeof outcome.details === 'object'
            ? (outcome.details as Record<string, unknown>)
            : {};
        return NextResponse.json(
          { success: false, error: outcome.error, code: outcome.code, ...details },
          { status: outcome.status }
        );
      }
      const stock = outcome.results[0]?.stock ?? {
        posted: false as const,
        reason: 'Stock was not updated.',
      };
      const postedLine = outcome.lines[0];
      const record = postedLine ? buildSavedPackRecord(postedLine) : null;
      const status = receivingLineHttpStatus(stock);
      return NextResponse.json(
        {
          success: status === 200,
          destination: stock.posted ? 'ledger' : 'session',
          record,
          stock,
          ...(status === 409 ? { error: stock.posted ? undefined : stock.reason, code: 'DELIVERY_CONFLICT' } : {}),
        },
        { status }
      );
    }

    const moneyError = receivingCaseCostAndRetailError(body);
    if (moneyError) {
      return NextResponse.json({ success: false, error: moneyError }, { status: 400 });
    }

    const validated = validateReceivingLogPostInput(body as Parameters<typeof validateReceivingLogPostInput>[0]);
    if (!validated.ok) {
      const status = receivingValidationHttpStatus(validated.error);
      return NextResponse.json(
        {
          success: false,
          error: validated.error,
          ...(status === 409 ? { code: 'RETIRED_DELIVERY_ID' } : {}),
        },
        { status }
      );
    }
    const input = validated.input;
    const sampleReason = sampleReceivingRejection(input);
    if (sampleReason) {
      return NextResponse.json({ success: false, error: sampleReason }, { status: 409 });
    }

    const supplierName = input.supplierId ? await getSupplierNameById(input.supplierId) : null;
    await assertReceivingDepartmentsChosen([input], supplierName);

    const record = buildSavedPackRecord(input);
    const posted = await postReceivingLogToInventory(input, actor.id, supplierName, undefined, true);
    const stock = posted.stock;

    const status = receivingLineHttpStatus(stock);
    return NextResponse.json(
      {
        success: status === 200,
        destination: stock.posted ? 'ledger' : 'session',
        record,
        stock,
        ...(status === 409 ? { error: stock.posted ? undefined : stock.reason, code: 'DELIVERY_CONFLICT' } : {}),
      },
      { status }
    );
  } catch (error) {
    if (
      error instanceof InventoryLedgerError &&
      (error.code === 'PACK_CHANGE_CONFIRMATION_REQUIRED' || error.code === 'UNIT_COST_ROUNDS_TO_ZERO')
    ) {
      const details =
        error.details && typeof error.details === 'object'
          ? (error.details as Record<string, unknown>)
          : {};
      return NextResponse.json(
        { success: false, error: error.message, code: error.code, ...details },
        { status: 409 }
      );
    }
    if (error instanceof InventoryLedgerError && error.code === 'DEPARTMENT_REQUIRED') {
      const body =
        error.details && typeof error.details === 'object'
          ? error.details
          : { success: false, error: error.message, field: 'department' };
      return NextResponse.json(body, { status: 400 });
    }
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    return handleApiRouteError(
      'POST /api/receiving-logs',
      error,
      'Failed to save the configured pack. Please try again.'
    );
  }
}
