import { cache, Fragment, Suspense } from 'react';
import { BuyList } from '@/components/features/orders/BuyList';
import { PurchaseOrderErrorBoundary } from '@/components/features/orders/PurchaseOrderErrorBoundary';
import { guardFreshPage } from '@/lib/auth/pageGuard';
import { parseOrderAlertSearch } from '@/lib/domains/orders/orderAlertLink';
import { getBuyListLevelsRsc } from '@/lib/domains/serverDataCache';
import { listSuppliers } from '@/lib/domains/suppliers/suppliers';
import type { SupplierDirectoryEntry } from '@/components/features/orders/supplierMail';
import { loadOperationalStoreSwitcherForUser } from '@/lib/domains/stores/operationalStoreSwitch';
import { getOperationalOrderingSettings } from '@/lib/domains/orders/orderingSettings';
import { OperationalStoreSwitcher } from '@/components/features/stores/OperationalStoreSwitcher';
import { InternalProductionSection } from '@/components/features/orders/InternalProductionSection';
import { getStockLevelsWithPosSales } from '@/lib/domains/inventory/stock';
import { getOperationalStockLevelsWithPosSales } from '@/lib/domains/stores/operationalStockLevels';
import { getOperationalStoreForRequest } from '@/lib/domains/stores/operationalStoreScope';
import { getEffectiveOrderingSettingsForStore } from '@/lib/domains/orders/orderingSettings';
import { computeInternalProductionForecast } from '@/lib/domains/orders/internalProductionForecast';

export const dynamic = 'force-dynamic';

const loadOrdersBuyList = cache(() => getBuyListLevelsRsc());

function oneParam(value: string | string[] | undefined): string | undefined {
  return typeof value === 'string' && value.trim() ? value : undefined;
}

function supplierDirectoryEntries(
  suppliers: Awaited<ReturnType<typeof listSuppliers>>
): SupplierDirectoryEntry[] {
  const next: SupplierDirectoryEntry[] = [];
  for (const row of suppliers) {
    const name = row.name?.trim();
    if (!name) continue;
    next.push({
      id: row.id,
      name,
      contactEmail: row.contactEmail ?? null,
    });
  }
  return next;
}

async function LiveOrders({
  alertFocus,
}: {
  alertFocus: ReturnType<typeof parseOrderAlertSearch>;
}) {
  const [levels, suppliers, initialOrderingSettings, scope, orderingSettings] =
    await Promise.all([
    loadOrdersBuyList(),
    listSuppliers(),
    getOperationalOrderingSettings(),
    getOperationalStoreForRequest(),
    getOperationalStoreForRequest().then((s) =>
      getEffectiveOrderingSettingsForStore(s.storeId)
    ),
  ]);
  const stockLevels =
    scope.multiStore
      ? await getOperationalStockLevelsWithPosSales(scope, orderingSettings.lookbackDays)
      : await getStockLevelsWithPosSales(orderingSettings.lookbackDays);
  const initialForecast = await computeInternalProductionForecast(
    stockLevels,
    orderingSettings,
    scope.multiStore ? scope : undefined
  );
  return (
    <>
      <BuyList
        levels={levels}
        alertFocus={alertFocus}
        initialSuppliers={supplierDirectoryEntries(suppliers)}
        initialOrderingSettings={initialOrderingSettings}
      />
      <InternalProductionSection initialForecast={initialForecast} />
    </>
  );
}

export default async function OrdersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await guardFreshPage('/orders');
  const storeSwitcher = await loadOperationalStoreSwitcherForUser(user);
  const raw = await searchParams;
  const alertFocus = parseOrderAlertSearch({
    department: oneParam(raw.department),
    alert: oneParam(raw.alert),
    name: oneParam(raw.name),
  });
  return (
    <PurchaseOrderErrorBoundary>
      <Fragment key={storeSwitcher?.activeStoreId ?? 'single'}>
        {storeSwitcher.show ? (
          <OperationalStoreSwitcher
            stores={storeSwitcher.stores}
            activeStoreId={storeSwitcher.activeStoreId}
          />
        ) : null}
        <Suspense fallback={<BuyList levels={null} alertFocus={alertFocus} />}>
          <LiveOrders alertFocus={alertFocus} />
        </Suspense>
      </Fragment>
    </PurchaseOrderErrorBoundary>
  );
}
