import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const COOKIE = 'pos_square_oauth_state';

function stateSecret(): string {
  const fromEnv = process.env.AUTH_SECRET?.trim() || process.env.POS_TOKEN_ENCRYPTION_KEY?.trim();
  if (!fromEnv) throw new Error('AUTH_SECRET is required for POS OAuth state.');
  return fromEnv;
}

export function createSquareOAuthState(): string {
  const nonce = randomBytes(16).toString('base64url');
  const sig = createHmac('sha256', stateSecret()).update(nonce).digest('base64url');
  return `${nonce}.${sig}`;
}

export function verifySquareOAuthState(state: string | null): boolean {
  if (!state?.includes('.')) return false;
  const [nonce, sig] = state.split('.');
  if (!nonce || !sig) return false;
  const expected = createHmac('sha256', stateSecret()).update(nonce).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export const squareOAuthStateCookie = {
  name: COOKIE,
  maxAgeSec: 600,
};