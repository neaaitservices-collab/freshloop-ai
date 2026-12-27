import { NextRequest, NextResponse } from 'next/server';
import { UnitDimension } from '@prisma/client';
import { z } from 'zod';
import { authErrorResponse } from '@/lib/auth/http';
import { requireSharedCatalogEditor } from '@/lib/auth/guardRoute';
import { apiErrorFromUnknown } from '@/lib/domains/ai/apiError';
import { parseJsonBody } from '@/lib/security/parseJsonBody';
import { assertMutationRateLimit } from '@/lib/security/rateLimit';
import {
  CatalogUnitInUseError,
  deleteCatalogUnit,
  updateCatalogUnit,
} from '@/lib/domains/catalog/unitCatalog';
import { clearReceivingUnitsCache } from '@/lib/domains/receiving/unitCatalogServer';

const updateBody = z.object({
  name: z.string().min(1).max(80).optional(),
  abbreviation: z.string().min(1).max(16).optional(),
  dimension: z.enum(['weight', 'volume', 'count', 'container']).optional(),
  factorToBase: z.number().finite().positive().optional(),
  archived: z.boolean().optional(),
});

export const dynamic = 'force-dynamic';

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireSharedCatalogEditor();
    const limited = assertMutationRateLimit(actor.id, 'admin-units-edit', 40);
    if (limited) return limited;
    const { id } = await context.params;
    const body = await parseJsonBody(req, updateBody);
    const unit = await updateCatalogUnit(id, {
      ...body,
      dimension: body.dimension as UnitDimension | undefined,
    });
    clearReceivingUnitsCache();
    return NextResponse.json({ success: true, unit });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    return apiErrorFromUnknown(error, 'Unit could not be updated.');
  }
}

export async function DELETE(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireSharedCatalogEditor();
    const limited = assertMutationRateLimit(actor.id, 'admin-units-delete', 20);
    if (limited) return limited;
    const { id } = await context.params;
    await deleteCatalogUnit(id);
    clearReceivingUnitsCache();
    return NextResponse.json({ success: true });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    if (error instanceof CatalogUnitInUseError) {
      return NextResponse.json(
        { success: false, error: error.message, code: error.code },
        { status: error.statusCode }
      );
    }
    return apiErrorFromUnknown(error, 'Unit could not be deleted.');
  }
}