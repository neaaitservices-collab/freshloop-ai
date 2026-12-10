import { NextRequest, NextResponse } from 'next/server';
import { apiErrorFromUnknown } from '@/lib/domains/ai/apiError';
import { authErrorResponse } from '@/lib/auth/http';
import { requireManagerStaff, requireOperationalStaff } from '@/lib/auth/guardRoute';
import { parseJsonBody } from '@/lib/security/parseJsonBody';
import { assertMutationRateLimit } from '@/lib/security/rateLimit';
import { labelSettingsPatchBodySchema } from '@/lib/security/schemas/labelSettings';
import {
  getStoreLabelSettingsForClient,
  saveStoreLabelSettings,
} from '@/lib/domains/labels/labelSettings';
import { DEFAULT_STORE_LABEL_SETTINGS } from '@/lib/domains/labels/labelSettingsTypes';
import { parseLabelSettingsPatch } from '@/lib/domains/labels/parseLabelSettings';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    await requireOperationalStaff();
    const settings = await getStoreLabelSettingsForClient();
    return NextResponse.json({
      success: true,
      settings: settings ?? { ...DEFAULT_STORE_LABEL_SETTINGS, logoSignedUrl: null },
    });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    return apiErrorFromUnknown(error, 'Label settings could not be loaded.');
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const actor = await requireManagerStaff();
    const limited = assertMutationRateLimit(actor.id, 'label-settings', 30);
    if (limited) return limited;

    const validated = await parseJsonBody(req, labelSettingsPatchBodySchema);
    const parsed = parseLabelSettingsPatch(validated);
    if ('error' in parsed) {
      return NextResponse.json({ success: false, error: parsed.error }, { status: 400 });
    }

    const settings = await saveStoreLabelSettings(parsed.settings);
    if (!settings) {
      return NextResponse.json({ success: false, error: 'Store is not configured.' }, { status: 400 });
    }
    return NextResponse.json({ success: true, settings });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    return apiErrorFromUnknown(error, 'Label settings could not be saved.');
  }
}