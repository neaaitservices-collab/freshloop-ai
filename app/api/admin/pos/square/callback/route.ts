import { NextRequest, NextResponse } from 'next/server';
import { requireAdminStaff } from '@/lib/auth/guardRoute';
import {
  posSquareOAuthStoreCookie,
  resolvePosOAuthStoreId,
} from '@/lib/domains/pos/operationalPosStore';
import { saveSquareTokens, upsertPendingSquareConnection } from '@/lib/domains/pos/connections';
import { squareOAuthRequest } from '@/lib/domains/pos/square/http';
import { squareRedirectUri } from '@/lib/domains/pos/square/config';
import {
  squareOAuthStateCookie,
  verifySquareOAuthState,
} from '@/lib/domains/pos/square/oauthState';
import { handleApiRouteError } from '@/lib/domains/ai/apiError';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    await requireAdminStaff();
    const code = req.nextUrl.searchParams.get('code');
    const state = req.nextUrl.searchParams.get('state');
    const cookieState = req.cookies.get(squareOAuthStateCookie.name)?.value ?? null;
    if (!verifySquareOAuthState(state) || !cookieState || state !== cookieState) {
      return NextResponse.json({ success: false, error: 'Invalid OAuth state.' }, { status: 400 });
    }
    if (!code) {
      return NextResponse.json({ success: false, error: 'Missing OAuth code.' }, { status: 400 });
    }
    const oauthStoreCookie = req.cookies.get(posSquareOAuthStoreCookie.name)?.value ?? null;
    const storeId = await resolvePosOAuthStoreId(oauthStoreCookie);
    await upsertPendingSquareConnection(storeId);
    const origin = process.env.NEXTAUTH_URL?.trim() || req.nextUrl.origin;
    const payload = await squareOAuthRequest<{
      access_token: string;
      refresh_token?: string;
      expires_at?: string;
      merchant_id?: string;
    }>({
      path: '/oauth2/token',
      body: {
        grant_type: 'authorization_code',
        code,
        redirect_uri: squareRedirectUri(origin),
      },
    });
    await saveSquareTokens({
      storeId,
      accessToken: payload.access_token,
      refreshToken: payload.refresh_token ?? null,
      expiresAt: payload.expires_at ? new Date(payload.expires_at) : null,
      merchantId: payload.merchant_id ?? null,
    });
    const settings = new URL('/admin/settings', origin);
    settings.searchParams.set('pos', 'connected');
    const response = NextResponse.redirect(settings.toString());
    response.cookies.delete(squareOAuthStateCookie.name);
    response.cookies.delete(posSquareOAuthStoreCookie.name);
    return response;
  } catch (error) {
    return handleApiRouteError(
      'GET /api/admin/pos/square/callback',
      error,
      'Square authorization failed.'
    );
  }
}