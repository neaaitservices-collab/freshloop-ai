import { NextRequest, NextResponse } from 'next/server';
import { authErrorResponse } from '@/lib/auth/http';
import { requireOperationalStaff } from '@/lib/auth/guardRoute';
import { apiErrorFromUnknown } from '@/lib/domains/ai/apiError';
import {
  cancelProductionDepartmentTransfer,
  confirmProductionDepartmentTransfer,
} from '@/lib/domains/inventory/productionDepartmentTransfers';
import { parseJsonBody } from '@/lib/security/parseJsonBody';
import { productionDepartmentTransferActionSchema } from '@/lib/security/schemas/productionDepartmentTransfer';
import { assertMutationRateLimit } from '@/lib/security/rateLimit';

export const dynamic = 'force-dynamic';

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireOperationalStaff();
    const limited = assertMutationRateLimit(actor.id, 'pdt-action', 40);
    if (limited) return limited;
    const { id } = await context.params;
    const body = await parseJsonBody(req, productionDepartmentTransferActionSchema);
    const roleSubject = { id: actor.id, role: actor.role, extraRoles: actor.extraRoles };
    if (body.action === 'cancel') {
      const result = await cancelProductionDepartmentTransfer({
        actor: roleSubject,
        transferId: id,
      });
      return NextResponse.json({ success: true, ...result });
    }
    const result = await confirmProductionDepartmentTransfer({
      actor: roleSubject,
      transferId: id,
      quantityReceived: body.quantityReceived,
      confirmMutationId: body.confirmMutationId,
    });
    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    return apiErrorFromUnknown(error, 'Transfer could not be updated.');
  }
}