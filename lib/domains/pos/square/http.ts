import { squareApiHost } from '@/lib/domains/pos/square/config';

export async function squareApiRequest<T>(input: {
  method: 'GET' | 'POST';
  path: string;
  accessToken: string;
  body?: unknown;
}): Promise<T> {
  const res = await fetch(`${squareApiHost()}${input.path}`, {
    method: input.method,
    headers: {
      Authorization: `Bearer ${input.accessToken}`,
      'Content-Type': 'application/json',
      'Square-Version': '2025-10-16',
    },
    body: input.body != null ? JSON.stringify(input.body) : undefined,
  });
  const payload = (await res.json().catch(() => ({}))) as T & { errors?: { detail?: string; code?: string }[] };
  if (!res.ok) {
    const msg = payload.errors?.[0]?.detail ?? payload.errors?.[0]?.code ?? res.statusText;
    throw new Error(msg || `Square API error (${res.status}).`);
  }
  return payload;
}

export async function squareOAuthRequest<T>(input: {
  path: string;
  body: Record<string, string>;
}): Promise<T> {
  const { squareApplicationId, squareApplicationSecret } = await import(
    '@/lib/domains/pos/square/config'
  );
  const res = await fetch(`${squareApiHost()}${input.path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Square-Version': '2025-10-16',
    },
    body: JSON.stringify({
      ...input.body,
      client_id: squareApplicationId(),
      client_secret: squareApplicationSecret(),
    }),
  });
  const payload = (await res.json().catch(() => ({}))) as T & { errors?: { detail?: string }[] };
  if (!res.ok) {
    const msg = payload.errors?.[0]?.detail ?? res.statusText;
    throw new Error(msg || `Square OAuth error (${res.status}).`);
  }
  return payload;
}