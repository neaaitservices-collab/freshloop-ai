import { NextRequest, NextResponse } from 'next/server';
import { getPlatformSettings, savePlatformSettings } from '@/lib/domains/stats/platformSettings';
import { apiErrorFromUnknown } from '@/lib/domains/ai/apiError';
import { authErrorResponse } from '@/lib/auth/http';
import { requireManagerStaff, requireOperationalStaff } from '@/lib/auth/guardRoute';
import { getFefoExpiryGraceDays } from '@/lib/domains/stats/fefoExpiryGraceDays';
import { parseJsonBody } from '@/lib/security/parseJsonBody';
import { assertMutationRateLimit } from '@/lib/security/rateLimit';
import { adminSettingsPatchBodySchema } from '@/lib/security/schemas/settings';
import { isAdmin } from '@/lib/utils/roles';
import { NO_STORE_HEADERS } from '@/lib/domains/http/noStoreHeaders';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    await requireOperationalStaff();
    const settings = await getPlatformSettings({ bypassCache: true });
    return NextResponse.json({ success: true, settings }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    return apiErrorFromUnknown(error, 'Settings could not be loaded.');
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const actor = await requireManagerStaff();
    const limited = assertMutationRateLimit(actor.id, 'admin-settings', 20);
    if (limited) return limited;

    const validated = await parseJsonBody(req, adminSettingsPatchBodySchema);
    let settingsToSave = validated;
    if (validated.fefoExpiryGraceDays !== undefined && !isAdmin(actor.role)) {
      const currentGrace = await getFefoExpiryGraceDays();
      if (validated.fefoExpiryGraceDays !== currentGrace) {
        return NextResponse.json(
          { success: false, error: 'Only an admin can change the FEFO expiration grace window.' },
          { status: 403 }
        );
      }
      const { fefoExpiryGraceDays: _fefoExpiryGraceDays, ...rest } = validated;
      settingsToSave = rest;
    }
    const settings = await savePlatformSettings(settingsToSave);
    return NextResponse.json({ success: true, settings });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    return apiErrorFromUnknown(error, 'Settings could not be saved.');
  }
}
