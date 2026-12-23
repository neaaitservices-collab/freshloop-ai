import { NextRequest, NextResponse } from 'next/server';
import { requireAdminStaff } from '@/lib/auth/guardRoute';
import {
  posSquareOAuthStoreCookie,
  posStoreIdForAdminRequest,
} from '@/lib/domains/pos/operationalPosStore';
import { upsertPendingSquareConnection } from '@/lib/domains/pos/connections';
import {
  createSquareOAuthState,
  squareOAuthStateCookie,
} from '@/lib/domains/pos/square/oauthState';
import {
  squareApplicationId,
  squareConnectHost,
  squareOAuthScopes,
  squareRedirectUri,
} from '@/lib/domains/pos/square/config';
import { handleApiRouteError } from '@/lib/domains/ai/apiError';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    await requireAdminStaff();
    const storeId = await posStoreIdForAdminRequest();
    await upsertPendingSquareConnection(storeId);
    const state = createSquareOAuthState();
    const origin = process.env.NEXTAUTH_URL?.trim() || req.nextUrl.origin;
    const redirect = new URL(`${squareConnectHost()}/oauth2/authorize`);
    redirect.searchParams.set('client_id', squareApplicationId());
    redirect.searchParams.set('scope', squareOAuthScopes());
    redirect.searchParams.set('state', state);
    redirect.searchParams.set('redirect_uri', squareRedirectUri(origin));
    const response = NextResponse.redirect(redirect.toString());
    response.cookies.set(squareOAuthStateCookie.name, state, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: squareOAuthStateCookie.maxAgeSec,
    });
    response.cookies.set(posSquareOAuthStoreCookie.name, storeId, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: posSquareOAuthStoreCookie.maxAgeSec,
    });
    return response;
  } catch (error) {
    return handleApiRouteError('GET /api/admin/pos/square/connect', error, 'Could not start Square OAuth.');
  }
}