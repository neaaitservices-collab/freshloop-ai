export type SquareEnvironment = 'sandbox' | 'production';

export function squareEnvironment(): SquareEnvironment {
  const raw = process.env.SQUARE_ENVIRONMENT?.trim().toLowerCase();
  return raw === 'production' ? 'production' : 'sandbox';
}

export function squareConnectHost(): string {
  return squareEnvironment() === 'production'
    ? 'https://connect.squareup.com'
    : 'https://connect.squareupsandbox.com';
}

export function squareApiHost(): string {
  return squareConnectHost();
}

export function squareApplicationId(): string {
  const id = process.env.SQUARE_APPLICATION_ID?.trim();
  if (!id) throw new Error('SQUARE_APPLICATION_ID is not configured.');
  return id;
}

export function squareApplicationSecret(): string {
  const secret = process.env.SQUARE_APPLICATION_SECRET?.trim();
  if (!secret) throw new Error('SQUARE_APPLICATION_SECRET is not configured.');
  return secret;
}

export function squareOAuthScopes(): string {
  return ['ITEMS_READ', 'ORDERS_READ', 'MERCHANT_PROFILE_READ'].join(' ');
}

export function squareRedirectUri(origin: string): string {
  return `${origin.replace(/\/$/, '')}/api/admin/pos/square/callback`;
}