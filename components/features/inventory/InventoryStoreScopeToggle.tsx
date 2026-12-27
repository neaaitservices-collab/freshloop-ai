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
  stores = [],
  activeStoreId = null,
  showStoreSwitcher = false,
  children,
}: {
  enabled: boolean;
  canSwitchStore: boolean;
  switchApiPath: string;
  stores?: { id: string; name: string }[];
  activeStoreId?: string | null;
  showStoreSwitcher?: boolean;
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

  const allowAllStores = enabled && mayViewAllStores;
  const showSwitcher =
    (showStoreSwitcher || allowAllStores) && stores.length >= 2;

  if (!showSwitcher) {
    return children;
  }

  const currentStoreId = activeStoreId ?? stores[0]?.id ?? '';

  const onScopeChange = (value: string) => {
    if (value === ALL_STORES_SCOPE_VALUE) {
      setScope('all');
      return;
    }
    setScope('mine');
  };

  const selectStore = async (_storeId: string): Promise<boolean> => {
    setScope('mine');
    router.refresh();
    return true;
  };

  const selectedValue = scope === 'all' ? ALL_STORES_SCOPE_VALUE : currentStoreId;

  return (
    <div className="space-y-3">
      <OperationalStoreSwitcher
        stores={stores}
        activeStoreId={activeStoreId}
        allowAllStores={allowAllStores}
        selectedValue={selectedValue}
        onScopeChange={onScopeChange}
      />
      {scope === 'mine' ? (
        children
      ) : (
        <div className="mx-auto w-full min-w-0 max-w-7xl px-3 pb-28 sm:px-6 sm:pb-12">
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