import type { ParsedLogoUpload } from '@/lib/domains/labels/logoValidation';
import {
  deleteStoreLogo,
  uploadStoreLogo,
} from '@/lib/domains/labels/storeLogoStorage';
import {
  getStoreLabelSettings,
  updateStoreLogoPath,
} from '@/lib/domains/labels/labelSettings';
import type { StoreLabelSettingsResponse } from '@/lib/domains/labels/labelSettingsTypes';
import { runStoreLogoReplacement } from '@/lib/domains/labels/replaceStoreLogoFlow';

export { runStoreLogoReplacement } from '@/lib/domains/labels/replaceStoreLogoFlow';

export async function replaceStoreLogoUpload(
  storeId: string,
  upload: ParsedLogoUpload
): Promise<{ settings: StoreLabelSettingsResponse } | { error: string }> {
  const existing = await getStoreLabelSettings();
  const previousPath = existing?.logoPath ?? null;

  return runStoreLogoReplacement({
    storeId,
    upload,
    previousPath,
    uploadFn: uploadStoreLogo,
    updatePathFn: updateStoreLogoPath,
    deleteFn: deleteStoreLogo,
  });
}