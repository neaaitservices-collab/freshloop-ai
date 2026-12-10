import type { ParsedLogoUpload } from '@/lib/domains/labels/logoValidation';
import type { StoreLabelSettingsResponse } from '@/lib/domains/labels/labelSettingsTypes';

type UploadResult = { path: string } | { error: string };
type DeleteResult = { ok: true } | { error: string };

export async function runStoreLogoReplacement(input: {
  storeId: string;
  upload: ParsedLogoUpload;
  previousPath: string | null;
  uploadFn: (
    storeId: string,
    buffer: Buffer,
    contentType: string,
    extension: string
  ) => Promise<UploadResult>;
  updatePathFn: (path: string | null) => Promise<StoreLabelSettingsResponse | null>;
  deleteFn: (path: string) => Promise<DeleteResult>;
}): Promise<{ settings: StoreLabelSettingsResponse } | { error: string }> {
  const uploaded = await input.uploadFn(
    input.storeId,
    input.upload.buffer,
    input.upload.contentType,
    input.upload.extension
  );
  if ('error' in uploaded) {
    return { error: uploaded.error };
  }

  const settings = await input.updatePathFn(uploaded.path);
  if (!settings) {
    return { error: 'Store label settings could not be updated.' };
  }

  if (input.previousPath && input.previousPath !== uploaded.path) {
    await input.deleteFn(input.previousPath);
  }

  return { settings };
}