export const ACTIVE_STORE_COOKIE = 'freshloop_active_store';

export const ACTIVE_STORE_COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 30;

export function activeStoreCookieOptions(): {
  httpOnly: boolean;
  sameSite: 'lax';
  path: string;
  secure: boolean;
  maxAge: number;
} {
  return {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    secure: process.env.NODE_ENV === 'production',
    maxAge: ACTIVE_STORE_COOKIE_MAX_AGE_SECONDS,
  };
}

export function readActiveStoreCookieValue(
  cookieHeader: string | undefined,
  getCookie?: (name: string) => string | undefined
): string | null {
  if (getCookie) {
    const direct = getCookie(ACTIVE_STORE_COOKIE)?.trim();
    return direct || null;
  }
  if (!cookieHeader?.trim()) return null;
  for (const part of cookieHeader.split(';')) {
    const [rawName, ...rest] = part.split('=');
    if (rawName?.trim() !== ACTIVE_STORE_COOKIE) continue;
    const value = rest.join('=').trim();
    return value || null;
  }
  return null;
}

export function isKnownStoreId(
  storeId: string | null | undefined,
  knownIds: ReadonlySet<string>
): boolean {
  const id = storeId?.trim();
  if (!id) return false;
  return knownIds.has(id);
}