import { Fragment, Suspense } from 'react';
import { InventoryRoute } from '@/components/features/inventory/InventoryRoute';
import { CaseBoard } from '@/components/features/inventory/CaseBoard';
import { FreshSessionSync } from '@/components/auth/FreshSessionSync';
import { guardFreshPage } from '@/lib/auth/pageGuard';
import { normalizePullSensitivityDays } from '@/lib/domains/inventory/pullSensitivity';
import { PLATFORM_DEFAULTS } from '@/lib/domains/stats/platformSettings';
import { getPlatformSettingsRsc, getStockLevelsRsc } from '@/lib/domains/serverDataCache';
import { hasAnyRole } from '@/lib/auth/effectiveRoles';
import { canManageInventory } from '@/lib/utils/roles';
import { loadOperationalStoreSwitcherForUser } from '@/lib/domains/stores/operationalStoreSwitch';
import { OperationalStoreSwitcher } from '@/components/features/stores/OperationalStoreSwitcher';
import { InventoryStoreScopeToggle } from '@/components/features/inventory/InventoryStoreScopeToggle';

export const dynamic = 'force-dynamic';

const skeletonPullDays = normalizePullSensitivityDays(PLATFORM_DEFAULTS.pullSensitivityDays);

async function LiveInventory({
  settingsPromise,
  isManagerRole,
}: {
  settingsPromise: ReturnType<typeof getPlatformSettingsRsc>;
  isManagerRole: boolean;
}) {
  const [settings, levels] = await Promise.all([settingsPromise, getStockLevelsRsc()]);
  const storePullDays = normalizePullSensitivityDays(settings.pullSensitivityDays);
  if (isManagerRole) {
    return <CaseBoard levels={levels} showReceipt storePullDays={storePullDays} />;
  }
  return <InventoryRoute levels={levels} storePullDays={storePullDays} />;
}

export default async function InventoryPage() {
  const user = await guardFreshPage('/inventory');
  const settingsPromise = getPlatformSettingsRsc();
  const storeSwitcher = await loadOperationalStoreSwitcherForUser(user);
  return (
    <Fragment key={storeSwitcher?.activeStoreId ?? 'single'}>
      <FreshSessionSync user={user} />
      {storeSwitcher.show ? (
        <OperationalStoreSwitcher
          stores={storeSwitcher.stores}
          activeStoreId={storeSwitcher.activeStoreId}
        />
      ) : null}
      <InventoryStoreScopeToggle
        enabled={storeSwitcher.showAllStoresToggle}
        canSwitchStore={storeSwitcher.canSwitchStore}
        switchApiPath="/api/stores/active"
      >
        <Suspense
          fallback={
            canManageInventory(user.role) || hasAnyRole(user, ['ADMIN', 'STORE_MANAGER', 'INVENTORY_MANAGER']) ? (
              <CaseBoard levels={null} showReceipt storePullDays={skeletonPullDays} />
            ) : (
              <InventoryRoute levels={null} storePullDays={skeletonPullDays} />
            )
          }
        >
          <LiveInventory settingsPromise={settingsPromise} isManagerRole={canManageInventory(user.role) || hasAnyRole(user, ['ADMIN', 'STORE_MANAGER', 'INVENTORY_MANAGER'])} />
        </Suspense>
      </InventoryStoreScopeToggle>
    </Fragment>
  );
}