'use client';

import { useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { useRole } from '@/components/auth/RoleProvider';
import { AllStoresInventoryPanel } from '@/components/features/admin/AllStoresInventoryPanel';
import {
  ALL_STORES_SCOPE_VALUE,
  OperationalStoreSwitcher,
} from '@/components/features/stores/OperationalStoreSwitcher';
import { canViewAllStoresInventorySubject } from '@/lib/auth/sharedCatalogAccess';

export function InventoryStoreScopeToggle({
  enabled,
  canSwitchStore,
  switchApiPath,
  stores,
  activeStoreId,
  showStoreSwitcher,
  children,
}: {
  enabled: boolean;
  canSwitchStore: boolean;
  switchApiPath: string;
  stores: { id: string; name: string }[];
  activeStoreId: string | null;
  showStoreSwitcher: boolean;
  children: ReactNode;
}) {
  const router = useRouter();
  const { activeUser } = useRole();
  const [scope, setScope] = useState<'mine' | 'all'>('mine');
  const mayViewAllStores = activeUser
    ? canViewAllStoresInventorySubject({
        role: activeUser.role,
        extraRoles: activeUser.extraRoles ?? [],
      })
    : false;

  const showUnifiedSwitcher =
    (enabled && mayViewAllStores) || (showStoreSwitcher && stores.length >= 2);

  if (!enabled || !mayViewAllStores) {
    if (showStoreSwitcher && stores.length >= 2) {
      return (
        <div className="space-y-3">
          <OperationalStoreSwitcher stores={stores} activeStoreId={activeStoreId} />
          {children}
        </div>
      );
    }
    return children;
  }

  const selectStore = async (_storeId: string): Promise<boolean> => {
    setScope('mine');
    router.refresh();
    return true;
  };

  const selectedValue =
    scope === 'all' ? ALL_STORES_SCOPE_VALUE : (activeStoreId ?? stores[0]?.id ?? '');

  return (
    <div className="space-y-3">
      {showUnifiedSwitcher ? (
        <OperationalStoreSwitcher
          stores={stores}
          activeStoreId={activeStoreId}
          allowAllStores={enabled && mayViewAllStores}
          selectedValue={enabled && mayViewAllStores ? selectedValue : undefined}
          onScopeChange={enabled && mayViewAllStores ? setScope : undefined}
        />
      ) : null}
      {scope === 'mine' ? (
        children
      ) : (
        <div className="mx-auto w-full min-w-0 max-w-7xl px-3 sm:px-6">
          <AllStoresInventoryPanel
            apiPath="/api/inventory/all-stores"
            canSwitchStore={canSwitchStore}
            switchApiPath={switchApiPath}
            onSelectStore={canSwitchStore ? selectStore : undefined}
          />
        </div>
      )}
    </div>
  );
}