import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { apiErrorFromUnknown } from '@/lib/domains/ai/apiError';
import { authErrorResponse } from '@/lib/auth/http';
import { requireReceivingPostStaff, requireReceivingStaff } from '@/lib/auth/guardRoute';
import { pendingDiscardMessage } from '@/lib/domains/receiving/pendingInvoiceQueue';
import {
  discardPendingInvoiceDraft,
  loadPendingInvoiceQueue,
  loadPendingInvoiceScan,
} from '@/lib/domains/receiving/pendingInvoiceStore';
import { parseJsonBody } from '@/lib/security/parseJsonBody';
import { assertMutationRateLimit } from '@/lib/security/rateLimit';

export const dynamic = 'force-dynamic';

const discardSchema = z
  .object({
    draftId: z.string().trim().min(1).max(128),
  })
  .strict();

export async function GET(req: NextRequest) {
  try {
    const actor = await requireReceivingStaff();
    const draftId = req.nextUrl.searchParams.get('draftId')?.trim() ?? '';
    if (draftId.length > 0 && draftId.length <= 128) {
      const draft = await loadPendingInvoiceScan(draftId);
      return NextResponse.json({ success: true, draft });
    }
    const pending = await loadPendingInvoiceQueue(actor.id);
    return NextResponse.json({ success: true, pending });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    return apiErrorFromUnknown(error, 'Pending invoices could not be loaded.');
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const actor = await requireReceivingPostStaff();
    const limited = assertMutationRateLimit(actor.id, 'receiving-invoices-pending-discard', 30);
    if (limited) return limited;
    const body = await parseJsonBody(req, discardSchema);
    const discarded = await discardPendingInvoiceDraft(actor.id, body.draftId);
    if (!discarded.ok) {
      return NextResponse.json(
        { success: false, error: pendingDiscardMessage(discarded.status) },
        { status: discarded.status }
      );
    }
    return NextResponse.json({ success: true });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    return apiErrorFromUnknown(error, 'The invoice could not be discarded.');
  }
}