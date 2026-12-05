import { NextResponse } from 'next/server';
import { authErrorResponse } from '@/lib/auth/http';
import { requireAuthenticatedStaff } from '@/lib/auth/guardRoute';
import { apiErrorFromUnknown } from '@/lib/domains/ai/apiError';
import { invoiceLineUnitPickerOptions } from '@/lib/domains/receiving/units';
import { loadReceivingUnitCatalog } from '@/lib/domains/receiving/unitCatalogServer';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    await requireAuthenticatedStaff();
    const catalog = await loadReceivingUnitCatalog();
    return NextResponse.json({
      success: true,
      options: invoiceLineUnitPickerOptions(catalog),
    });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    return apiErrorFromUnknown(error, 'Unit catalog could not be loaded.');
  }
}