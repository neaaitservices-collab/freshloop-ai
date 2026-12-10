import { NextRequest, NextResponse } from 'next/server';
import { apiErrorFromUnknown } from '@/lib/domains/ai/apiError';
import { authErrorResponse } from '@/lib/auth/http';
import { requireAdminStaff } from '@/lib/auth/guardRoute';
import { assertMutationRateLimit } from '@/lib/security/rateLimit';
import { resolveInventoryStoreId } from '@/lib/domains/manufacturing/prepIngredientOptions';
import { validateLogoUpload } from '@/lib/domains/labels/logoValidation';
import {
  deleteStoreLogo,
  uploadStoreLogo,
} from '@/lib/domains/labels/storeLogoStorage';
import {
  getStoreLabelSettingsForClient,
  updateStoreLogoPath,
} from '@/lib/domains/labels/labelSettings';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    const actor = await requireAdminStaff();
    const limited = assertMutationRateLimit(actor.id, 'label-logo-upload', 10);
    if (limited) return limited;

    const storeId = await resolveInventoryStoreId();
    if (!storeId) {
      return NextResponse.json({ success: false, error: 'Store is not configured.' }, { status: 400 });
    }

    const form = await req.formData();
    const file = form.get('file');
    if (!(file instanceof File)) {
      return NextResponse.json({ success: false, error: 'Choose a logo file to upload.' }, { status: 400 });
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const checked = validateLogoUpload(file.name, file.type, buffer);
    if ('error' in checked) {
      return NextResponse.json({ success: false, error: checked.error }, { status: 400 });
    }

    const existing = await getStoreLabelSettingsForClient();
    if (existing?.logoPath) {
      await deleteStoreLogo(existing.logoPath);
    }

    const uploaded = await uploadStoreLogo(
      storeId,
      checked.ok.buffer,
      checked.ok.contentType,
      checked.ok.extension
    );
    if ('error' in uploaded) {
      return NextResponse.json({ success: false, error: uploaded.error }, { status: 502 });
    }

    const settings = await updateStoreLogoPath(uploaded.path);
    return NextResponse.json({ success: true, settings });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    return apiErrorFromUnknown(error, 'Logo could not be uploaded.');
  }
}

export async function DELETE() {
  try {
    const actor = await requireAdminStaff();
    const limited = assertMutationRateLimit(actor.id, 'label-logo-delete', 10);
    if (limited) return limited;

    const existing = await getStoreLabelSettingsForClient();
    if (existing?.logoPath) {
      const removed = await deleteStoreLogo(existing.logoPath);
      if ('error' in removed) {
        return NextResponse.json({ success: false, error: removed.error }, { status: 502 });
      }
    }

    const settings = await updateStoreLogoPath(null);
    return NextResponse.json({ success: true, settings });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    return apiErrorFromUnknown(error, 'Logo could not be removed.');
  }
}