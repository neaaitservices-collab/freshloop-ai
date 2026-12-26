import { NextRequest, NextResponse } from 'next/server';
import { authErrorResponse } from '@/lib/auth/http';
import { requireOperationalStaff } from '@/lib/auth/guardRoute';
import { apiErrorFromUnknown } from '@/lib/domains/ai/apiError';
import { assertCountSessionAccessById } from '@/lib/domains/inventory/countSessions/countSessionAssignment';
import { listCountSessionProducts } from '@/lib/domains/inventory/countSessions/countSessionProducts';
import { countSessionIdSchema } from '@/lib/security/schemas/countSessions';
import { hasAnyRole } from '@/lib/auth/effectiveRoles';
import { canManageInventory } from '@/lib/utils/roles';

export const dynamic = 'force-dynamic';

type RouteParams = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: RouteParams) {
  try {
    const actor = await requireOperationalStaff();
    const { id } = await params;
    const sessionId = countSessionIdSchema.parse(id);
    if (
      !(
        canManageInventory(actor.role) ||
        hasAnyRole(actor, ['ADMIN', 'STORE_MANAGER', 'INVENTORY_MANAGER'])
      )
    ) {
      await assertCountSessionAccessById({
        sessionId,
        actorId: actor.id,
        role: actor.role,
        extraRoles: actor.extraRoles ?? [],
      });
    }
    const products = await listCountSessionProducts(sessionId);
    return NextResponse.json({ success: true, products });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    return apiErrorFromUnknown(error, 'Could not load count products.');
  }
}