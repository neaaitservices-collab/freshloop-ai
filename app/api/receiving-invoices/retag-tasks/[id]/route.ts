import { NextRequest, NextResponse } from 'next/server';
import { authErrorResponse } from '@/lib/auth/http';
import { requireInventoryManagerStaff } from '@/lib/auth/guardRoute';
import { apiErrorFromUnknown } from '@/lib/domains/ai/apiError';
import {
  markAllPriceRetagLinesDone,
  markPriceRetagLineDone,
} from '@/lib/domains/receiving/priceRetagTasks';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const patchSchema = z
  .union([
    z.object({ lineId: z.string().trim().min(1), done: z.literal(true) }).strict(),
    z.object({ allDone: z.literal(true) }).strict(),
  ]);

type RouteParams = { params: Promise<{ id: string }> };

export async function PATCH(req: NextRequest, { params }: RouteParams) {
  try {
    const actor = await requireInventoryManagerStaff();
    const { id: taskId } = await params;
    const body = patchSchema.parse(await req.json());
    const task =
      'allDone' in body
        ? await markAllPriceRetagLinesDone({ taskId, actorId: actor.id })
        : await markPriceRetagLineDone({
            taskId,
            lineId: body.lineId,
            actorId: actor.id,
          });
    if (!task) {
      return NextResponse.json({ success: false, error: 'Task not found.' }, { status: 404 });
    }
    return NextResponse.json({ success: true, task });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    return apiErrorFromUnknown(error, 'Could not update re-tag task.');
  }
}