import { NextRequest, NextResponse } from 'next/server';
import { authErrorResponse } from '@/lib/auth/http';
import { requireOperationalStaff } from '@/lib/auth/guardRoute';
import { apiErrorFromUnknown } from '@/lib/domains/ai/apiError';
import {
  listPendingProductionTransfersForCurrentStore,
  sendProductionDepartmentTransfer,
} from '@/lib/domains/inventory/productionDepartmentTransfers';
import { parseJsonBody } from '@/lib/security/parseJsonBody';
import { sendProductionDepartmentTransferSchema } from '@/lib/security/schemas/productionDepartmentTransfer';
import { assertMutationRateLimit } from '@/lib/security/rateLimit';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    await requireOperationalStaff();
    const pendingTransfers = await listPendingProductionTransfersForCurrentStore();
    return NextResponse.json({ success: true, pendingTransfers });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    return apiErrorFromUnknown(error, 'Pending transfers could not be loaded.');
  }
}

export async function POST(req: NextRequest) {
  try {
    const actor = await requireOperationalStaff();
    const limited = assertMutationRateLimit(actor.id, 'pdt-send', 40);
    if (limited) return limited;
    const body = await parseJsonBody(req, sendProductionDepartmentTransferSchema);
    const result = await sendProductionDepartmentTransfer({
      actor: { id: actor.id, role: actor.role, extraRoles: actor.extraRoles },
      productId: body.productId,
      destinationDepartment: body.destinationDepartment,
      quantity: body.quantity,
      clientMutationId: body.clientMutationId,
      note: body.note,
    });
    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    return apiErrorFromUnknown(error, 'Production transfer could not be sent.');
  }
}