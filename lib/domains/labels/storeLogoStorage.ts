import 'server-only';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { logServerError } from '@/lib/domains/ai/apiError';

export const STORE_LOGOS_BUCKET = 'store-logos';
const SIGNED_URL_SECONDS = 60 * 30;

function supabaseAdmin(): SupabaseClient | null {
  const url = process.env.SUPABASE_URL?.trim();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !key) return null;
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

export function storeLogoObjectPath(storeId: string, extension: string): string {
  return `${storeId}/logo.${extension}`;
}

export async function uploadStoreLogo(
  storeId: string,
  buffer: Buffer,
  contentType: string,
  extension: string
): Promise<{ path: string } | { error: string }> {
  const client = supabaseAdmin();
  if (!client) {
    return { error: 'Logo storage is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.' };
  }
  const path = storeLogoObjectPath(storeId, extension);
  const { error } = await client.storage.from(STORE_LOGOS_BUCKET).upload(path, buffer, {
    contentType,
    upsert: true,
  });
  if (error) return { error: error.message };
  return { path };
}

export async function deleteStoreLogo(path: string): Promise<{ ok: true } | { error: string }> {
  const client = supabaseAdmin();
  if (!client) {
    return { error: 'Logo storage is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.' };
  }
  const { error } = await client.storage.from(STORE_LOGOS_BUCKET).remove([path]);
  if (error) return { error: error.message };
  return { ok: true };
}

export async function createStoreLogoSignedUrl(path: string | null): Promise<string | null> {
  if (!path) return null;
  try {
    const client = supabaseAdmin();
    if (!client) return null;
    const { data, error } = await client.storage
      .from(STORE_LOGOS_BUCKET)
      .createSignedUrl(path, SIGNED_URL_SECONDS);
    if (error) {
      logServerError('store-logo.createSignedUrl', error, { path });
      return null;
    }
    if (!data?.signedUrl) return null;
    return data.signedUrl;
  } catch (error) {
    logServerError('store-logo.createSignedUrl', error, { path });
    return null;
  }
}