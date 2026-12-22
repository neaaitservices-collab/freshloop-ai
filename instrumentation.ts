export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { assertProductionEnv } = await import('@/lib/env/server');
    assertProductionEnv();
  }
}

// External error alerting (for example Sentry) can subscribe to these structured request-error logs later; no DSN is required now.
export async function onRequestError(
  error: unknown,
  request: { path: string; method: string },
  context: { routerKind: string; routePath: string; routeType: string },
): Promise<void> {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  try {
    const { logServerError } = await import('@/lib/domains/ai/apiError');
    const path = request.path.split('?')[0];
    const operation = `${request.method} ${context.routeType}`;
    logServerError('request-error', error, { path, route: context.routePath, operation });
  } catch {
    // Never throw from onRequestError.
  }
}
