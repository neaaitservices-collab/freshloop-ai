import { NextRequest, NextResponse } from 'next/server';
import { apiErrorFromUnknown } from '@/lib/domains/ai/apiError';
import { authErrorResponse } from '@/lib/auth/http';
import { requireInventoryManagerStaff } from '@/lib/auth/guardRoute';
import { getBuyListLevelsWithForecast } from '@/lib/domains/inventory/buyListLevels';
import { buyForecastQuerySchema } from '@/lib/security/schemas/buyForecast';
import { NO_STORE_HEADERS } from '@/lib/domains/http/noStoreHeaders';
import {
  applyBuyForecastQueryToSettings,
  buyForecastOverridesToSettingsPartial,
  effectiveBuyForecastResponseConfig,
  explicitBuyForecastOverridesFromSearchParams,
  getOperationalOrderingSettings,
} from '@/lib/domains/orders/orderingSettings';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    await requireInventoryManagerStaff();
    const raw = Object.fromEntries(req.nextUrl.searchParams.entries());
    const query = buyForecastQuerySchema.parse(raw);
    const forecastOverrides = explicitBuyForecastOverridesFromSearchParams(
      req.nextUrl.searchParams,
      query
    );
    const [levels, orderingSettings] = await Promise.all([
      getBuyListLevelsWithForecast(undefined, {
        bypassCache: true,
        forecastOverrides,
      }),
      getOperationalOrderingSettings(),
    ]);
    const effectiveSettings = applyBuyForecastQueryToSettings(
      orderingSettings,
      buyForecastOverridesToSettingsPartial(forecastOverrides)
    );
    const low = levels.filter((row) => row.low);
    const forecastDriven = low.filter((row) => row.forecastDriven);
    return NextResponse.json(
      {
        success: true,
        config: effectiveBuyForecastResponseConfig(effectiveSettings),
        count: levels.length,
        lowCount: low.length,
        forecastDrivenCount: forecastDriven.length,
        orderCost: Number(low.reduce((sum, row) => sum + row.orderCost, 0).toFixed(2)),
        levels,
        orderingSettings,
      },
      { headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    return apiErrorFromUnknown(error, 'Buy list forecast could not be loaded.');
  }
}