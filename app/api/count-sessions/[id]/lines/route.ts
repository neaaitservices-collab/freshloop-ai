import { NextRequest, NextResponse } from 'next/server';
import { authErrorResponse } from '@/lib/auth/http';
import { requireOperationalStaff } from '@/lib/auth/guardRoute';
import { apiErrorFromUnknown } from '@/lib/domains/ai/apiError';
import { upsertCountLine } from '@/lib/domains/inventory/countSessions/countSessions';
import { parseJsonBody } from '@/lib/security/parseJsonBody';
import { assertMutationRateLimit } from '@/lib/security/rateLimit';
import { countLineUpsertSchema, countSessionIdSchema } from '@/lib/security/schemas/countSessions';

export const dynamic = 'force-dynamic';

type RouteParams = { params: Promise<{ id: string }> };

export async function POST(req: NextRequest, { params }: RouteParams) {
  try {
    const actor = await requireOperationalStaff();
    const limited = assertMutationRateLimit(actor.id, 'count-line-upsert', 120);
    if (limited) return limited;
    const { id } = await params;
    const sessionId = countSessionIdSchema.parse(id);
    const body = await parseJsonBody(req, countLineUpsertSchema);
    const line = await upsertCountLine({
      sessionId,
      actorId: actor.id,
      actorRole: actor.role,
      actorExtraRoles: actor.extraRoles ?? [],
      productId: body.productId,
      location: body.location,
      quantity: body.quantity,
      unit: body.unit,
      pendingVendorCredit: body.pendingVendorCredit,
      barcode: body.barcode ?? null,
    });
    return NextResponse.json({ success: true, line });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    return apiErrorFromUnknown(error, 'Could not save count line.');
  }
}