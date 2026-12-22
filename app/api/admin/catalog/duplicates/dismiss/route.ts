import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { apiErrorFromUnknown } from '@/lib/domains/ai/apiError';
import { authErrorResponse } from '@/lib/auth/http';
import { requireSessionUser } from '@/lib/auth/session';
import { dismissDuplicateGroup } from '@/lib/domains/inventory/catalogDuplicateDismissals';
import { invalidateDuplicateCatalogCache } from '@/lib/domains/inventory/catalogMerge';
import { prisma } from '@/lib/domains/inventory/ledger';
import { parseJsonBody } from '@/lib/security/parseJsonBody';
import { assertMutationRateLimit } from '@/lib/security/rateLimit';
import { productIdSchema } from '@/lib/security/schemas/common';

const dismissBodySchema = z
  .object({
    productIds: z.array(productIdSchema).min(2).max(20),
  })
  .strict();

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    const actor = await requireSessionUser();
    if (actor.role !== 'ADMIN') {
      return NextResponse.json(
        { success: false, error: 'Only an admin can dismiss duplicate catalog SKUs.' },
        { status: 403 }
      );
    }
    const limited = assertMutationRateLimit(actor.id, 'admin-catalog-duplicate-dismiss', 30);
    if (limited) return limited;
    const body = await parseJsonBody(req, dismissBodySchema);
    const ids = [...new Set(body.productIds.map((id) => id.trim()).filter(Boolean))];
    if (ids.length < 2) {
      return NextResponse.json(
        { success: false, error: 'Select at least two different SKUs to keep separate.' },
        { status: 400 }
      );
    }
    const found = await prisma.product.count({ where: { id: { in: ids } } });
    if (found !== ids.length) {
      return NextResponse.json(
        { success: false, error: 'One or more SKUs were not found.' },
        { status: 400 }
      );
    }
    const result = await dismissDuplicateGroup(ids, actor.id);
    invalidateDuplicateCatalogCache();
    return NextResponse.json({ success: true, dismissedPairs: result.dismissedPairs });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    return apiErrorFromUnknown(error, 'Duplicate SKUs could not be kept separate.');
  }
}