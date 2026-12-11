import { squareApiHost } from '@/lib/domains/pos/square/config';
import { logServerError } from '@/lib/domains/ai/apiError';

export const SQUARE_FETCH_TIMEOUT_MS = 15_000;

let fetchImpl: typeof fetch = fetch;

/** Test-only: replace the fetch implementation (restore with `null`). */
export function setSquareFetchForTests(impl: typeof fetch | null): void {
  fetchImpl = impl ?? fetch;
}

export class SquareHttpTimeoutError extends Error {
  constructor(path: string) {
    super(`Square API request timed out after ${SQUARE_FETCH_TIMEOUT_MS / 1000}s (${path}).`);
    this.name = 'SquareHttpTimeoutError';
  }
}

async function squareTimedFetch(
  url: string,
  init: RequestInit,
  pathForLog: string
): Promise<Response> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), SQUARE_FETCH_TIMEOUT_MS);
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal });
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      const timeoutError = new SquareHttpTimeoutError(pathForLog);
      logServerError('square.http', timeoutError, { path: pathForLog });
      throw timeoutError;
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

export async function squareApiRequest<T>(input: {
  method: 'GET' | 'POST';
  path: string;
  accessToken: string;
  body?: unknown;
}): Promise<T> {
  const res = await squareTimedFetch(
    `${squareApiHost()}${input.path}`,
    {
      method: input.method,
      headers: {
        Authorization: `Bearer ${input.accessToken}`,
        'Content-Type': 'application/json',
        'Square-Version': '2025-10-16',
      },
      body: input.body != null ? JSON.stringify(input.body) : undefined,
    },
    input.path
  );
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
  const res = await squareTimedFetch(
    `${squareApiHost()}${input.path}`,
    {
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
    },
    input.path
  );
  const payload = (await res.json().catch(() => ({}))) as T & { errors?: { detail?: string }[] };
  if (!res.ok) {
    const msg = payload.errors?.[0]?.detail ?? res.statusText;
    throw new Error(msg || `Square OAuth error (${res.status}).`);
  }
  return payload;
}