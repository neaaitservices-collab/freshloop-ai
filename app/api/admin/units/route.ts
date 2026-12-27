import { NextRequest, NextResponse } from 'next/server';
import { UnitDimension } from '@prisma/client';
import { z } from 'zod';
import { authErrorResponse } from '@/lib/auth/http';
import { requireManagerStaff, requireSharedCatalogEditor } from '@/lib/auth/guardRoute';
import { apiErrorFromUnknown } from '@/lib/domains/ai/apiError';
import { parseJsonBody } from '@/lib/security/parseJsonBody';
import { assertMutationRateLimit } from '@/lib/security/rateLimit';
import {
  archiveCatalogUnit,
  createCatalogUnit,
  listCatalogUnits,
} from '@/lib/domains/catalog/unitCatalog';
import { clearReceivingUnitsCache } from '@/lib/domains/receiving/unitCatalogServer';

const createBody = z.object({
  name: z.string().min(1).max(80),
  abbreviation: z.string().min(1).max(16),
  dimension: z.enum(['weight', 'volume', 'count', 'container']),
  factorToBase: z.number().finite().positive(),
});

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    await requireManagerStaff();
    const units = await listCatalogUnits(true);
    return NextResponse.json({ success: true, units });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    return apiErrorFromUnknown(error, 'Units could not be loaded.');
  }
}

export async function POST(req: NextRequest) {
  try {
    const actor = await requireSharedCatalogEditor();
    const limited = assertMutationRateLimit(actor.id, 'admin-units', 30);
    if (limited) return limited;
    const body = await parseJsonBody(req, createBody);
    const unit = await createCatalogUnit({
      name: body.name,
      abbreviation: body.abbreviation,
      dimension: body.dimension as UnitDimension,
      factorToBase: body.factorToBase,
    });
    clearReceivingUnitsCache();
    return NextResponse.json({ success: true, unit });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    return apiErrorFromUnknown(error, 'Unit could not be created.');
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const actor = await requireSharedCatalogEditor();
    const limited = assertMutationRateLimit(actor.id, 'admin-units-archive', 30);
    if (limited) return limited;
    const body = await parseJsonBody(
      req,
      z.object({ unitId: z.string().uuid(), archive: z.literal(true) })
    );
    const unit = await archiveCatalogUnit(body.unitId);
    clearReceivingUnitsCache();
    return NextResponse.json({ success: true, unit });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    return apiErrorFromUnknown(error, 'Unit could not be archived.');
  }
}