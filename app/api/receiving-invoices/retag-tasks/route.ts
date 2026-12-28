import { NextRequest, NextResponse } from 'next/server';
import { authErrorResponse } from '@/lib/auth/http';
import { requireInventoryManagerStaff } from '@/lib/auth/guardRoute';
import { hasAnyRole } from '@/lib/auth/effectiveRoles';
import { apiErrorFromUnknown } from '@/lib/domains/ai/apiError';
import {
  createPriceRetagTaskForInvoice,
  listOpenPriceRetagTasks,
} from '@/lib/domains/receiving/priceRetagTasks';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const postSchema = z.object({ invoiceId: z.string().trim().min(1).max(128) }).strict();

export async function POST(req: NextRequest) {
  try {
    const actor = await requireInventoryManagerStaff();
    if (!hasAnyRole(actor, ['ADMIN', 'INVENTORY_MANAGER'])) {
      return NextResponse.json(
        { success: false, error: 'Only an inventory manager or admin can delegate re-tag tasks.' },
        { status: 403 }
      );
    }
    const body = postSchema.parse(await req.json());
    const task = await createPriceRetagTaskForInvoice({
      invoiceId: body.invoiceId,
      createdBy: actor.id,
    });
    if (!task) {
      return NextResponse.json({ success: false, error: 'Nothing to delegate for that invoice.' }, { status: 404 });
    }
    return NextResponse.json({ success: true, task });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    return apiErrorFromUnknown(error, 'Could not delegate re-tag tasks.');
  }
}

export async function GET(req: NextRequest) {
  try {
    await requireInventoryManagerStaff();
    const status = req.nextUrl.searchParams.get('status')?.trim() ?? 'OPEN';
    if (status !== 'OPEN') {
      return NextResponse.json({ success: false, error: 'Only OPEN tasks are listed.' }, { status: 400 });
    }
    const tasks = await listOpenPriceRetagTasks();
    return NextResponse.json({ success: true, tasks });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    return apiErrorFromUnknown(error, 'Re-tag tasks could not be loaded.');
  }
}