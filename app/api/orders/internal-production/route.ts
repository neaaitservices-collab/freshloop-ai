import { NextResponse } from 'next/server';
import { authErrorResponse } from '@/lib/auth/http';
import { requireInventoryManagerStaff } from '@/lib/auth/guardRoute';
import { apiErrorFromUnknown } from '@/lib/domains/ai/apiError';
import { getStockLevelsWithPosSales } from '@/lib/domains/inventory/stock';
import { getOperationalStoreForRequest } from '@/lib/domains/stores/operationalStoreScope';
import { getOperationalStockLevelsWithPosSales } from '@/lib/domains/stores/operationalStockLevels';
import { getEffectiveOrderingSettingsForStore } from '@/lib/domains/orders/orderingSettings';
import { computeInternalProductionForecast } from '@/lib/domains/orders/internalProductionForecast';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    await requireInventoryManagerStaff();
    const scope = await getOperationalStoreForRequest();
    const settings = await getEffectiveOrderingSettingsForStore(scope.storeId);
    const levels =
      scope.multiStore
        ? await getOperationalStockLevelsWithPosSales(scope, settings.lookbackDays)
        : await getStockLevelsWithPosSales(settings.lookbackDays);
    const forecast = await computeInternalProductionForecast(
      levels,
      settings,
      scope.multiStore ? scope : undefined
    );
    return NextResponse.json({
      success: true,
      forecast: {
        products: forecast.products,
        ingredients: forecast.ingredients,
      },
    });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    return apiErrorFromUnknown(error, 'Internal production forecast could not be loaded.');
  }
}