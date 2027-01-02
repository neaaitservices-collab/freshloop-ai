import { NextRequest, NextResponse } from 'next/server';
import { authErrorResponse } from '@/lib/auth/http';
import { requireReceivingPostStaff, requireReceivingStaff } from '@/lib/auth/guardRoute';
import { hasAnyRole } from '@/lib/auth/effectiveRoles';
import { handleApiRouteError } from '@/lib/domains/ai/apiError';
import { InventoryLedgerError } from '@/lib/domains/inventory/ledger';
import {
  confirmOrderDelivery,
  linkInvoiceToOrder,
  listOpenOrdersForSupplier,
  requestOrderCredits,
} from '@/lib/domains/orders/receiveAgainstOrder';
import { getOperationalStoreForRequest } from '@/lib/domains/stores/operationalStoreScope';
import { parseJsonBody } from '@/lib/security/parseJsonBody';
import { assertMutationRateLimit } from '@/lib/security/rateLimit';
import {
  receiveAgainstOrderBodySchema,
  receiveAgainstOrderQuerySchema,
} from '@/lib/security/schemas/receiveAgainstOrder';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    await requireReceivingStaff();
    const parsed = receiveAgainstOrderQuerySchema.safeParse({
      supplierId: req.nextUrl.searchParams.get('supplierId') ?? '',
    });
    if (!parsed.success) {
      return NextResponse.json({ success: false, error: 'A supplier id is required.' }, { status: 400 });
    }
    const scope = await getOperationalStoreForRequest();
    const result = await listOpenOrdersForSupplier(
      parsed.data.supplierId,
      scope.multiStore ? scope : undefined
    );
    return NextResponse.json({
      success: true,
      orders: result.orders,
      migrationPending: result.migrationPending,
    });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    return handleApiRouteError(
      'GET /api/orders/receive-against-order',
      error,
      'Open orders could not be loaded.'
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const actor = await requireReceivingPostStaff();
    const limited = assertMutationRateLimit(actor.id, 'receive-against-order', 60);
    if (limited) return limited;
    const body = await parseJsonBody(req, receiveAgainstOrderBodySchema);
    const actorIsManager = hasAnyRole(actor, ['ADMIN', 'STORE_MANAGER', 'INVENTORY_MANAGER']);
    if (body.action === 'confirm') {
      const result = await confirmOrderDelivery({
        purchaseOrderId: body.purchaseOrderId,
        receivedLines: body.receivedLines,
        linkedInvoice: body.linkedInvoice,
        actorId: actor.id,
        actorIsManager,
        manualReviewOverride: body.manualReviewOverride === true,
        closeWithoutInvoice: body.closeWithoutInvoice,
      });
      return NextResponse.json({ success: true, ...result });
    }
    if (body.action === 'link_invoice') {
      const result = await linkInvoiceToOrder({
        purchaseOrderId: body.purchaseOrderId,
        linkedInvoice: body.linkedInvoice,
        actorId: actor.id,
        actorIsManager,
        manualReviewOverride: body.manualReviewOverride === true,
      });
      return NextResponse.json({ success: true, ...result });
    }
    const result = await requestOrderCredits({
      purchaseOrderId: body.purchaseOrderId,
      actorId: actor.id,
      actorIsManager,
      manualReviewOverride: body.manualReviewOverride === true,
    });
    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    if (error instanceof InventoryLedgerError) {
      return NextResponse.json(
        { success: false, error: error.message, code: error.code },
        { status: error.statusCode }
      );
    }
    return handleApiRouteError(
      'POST /api/orders/receive-against-order',
      error,
      'The order could not be received.'
    );
  }
}
