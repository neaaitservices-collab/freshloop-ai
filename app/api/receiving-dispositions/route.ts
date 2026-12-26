import { NextRequest, NextResponse } from 'next/server';
import {
  createReceivingDisposition,
  listHiddenReceivingLogIds,
  listPendingVendorCredits,
  ReceivingDispositionNotFoundError,
} from '@/lib/domains/receiving/receivingDisposition';
import { authErrorResponse } from '@/lib/auth/http';
import { requireReceivingStaff } from '@/lib/auth/guardRoute';
import { apiErrorFromUnknown } from '@/lib/domains/ai/apiError';
import { parseJsonBody } from '@/lib/security/parseJsonBody';
import { assertMutationRateLimit } from '@/lib/security/rateLimit';
import { receivingDispositionBodySchema } from '@/lib/security/schemas/receivingDisposition';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    await requireReceivingStaff();
    const [pendingCredits, hiddenLogIds] = await Promise.all([
      listPendingVendorCredits(),
      listHiddenReceivingLogIds(),
    ]);
    return NextResponse.json({ success: true, pendingCredits, hiddenLogIds });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    return apiErrorFromUnknown(error, 'Could not load receiving dispositions.');
  }
}

export async function POST(req: NextRequest) {
  try {
    const actor = await requireReceivingStaff();
    const limited = assertMutationRateLimit(actor.id, 'receiving-dispositions-create', 40);
    if (limited) return limited;

    const body = await parseJsonBody(req, receivingDispositionBodySchema);

    const row = await createReceivingDisposition({
      externalLogId: body.externalLogId,
      itemName: body.itemName,
      casesReceived: body.casesReceived,
      caseCost: body.caseCost,
      reason: body.reason,
      note: body.note ?? null,
      actorId: actor.id,
    });

    const [pendingCredits, hiddenLogIds] = await Promise.all([
      listPendingVendorCredits(),
      listHiddenReceivingLogIds(),
    ]);

    return NextResponse.json({
      success: true,
      disposition: row,
      pendingCredits,
      hiddenLogIds,
    });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    if (error instanceof ReceivingDispositionNotFoundError) {
      return NextResponse.json({ success: false, error: 'Disposition not found.' }, { status: 404 });
    }
    return apiErrorFromUnknown(error, 'Could not save disposition.');
  }
}
