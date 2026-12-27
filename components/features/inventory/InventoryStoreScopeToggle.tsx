'use client';

import { useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { useRole } from '@/components/auth/RoleProvider';
import { AllStoresInventoryPanel } from '@/components/features/admin/AllStoresInventoryPanel';
import { canViewAllStoresInventorySubject } from '@/lib/auth/sharedCatalogAccess';
import { FOCUS_RING } from '@/lib/ui/focusRing';
import { cn } from '@/lib/utils/cn';

export function InventoryStoreScopeToggle({
  enabled,
  canSwitchStore,
  switchApiPath,
  children,
}: {
  enabled: boolean;
  canSwitchStore: boolean;
  switchApiPath: string;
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

  if (!enabled || !mayViewAllStores) return children;

  const selectStore = async (_storeId: string): Promise<boolean> => {
    setScope('mine');
    router.refresh();
    return true;
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2" role="group" aria-label="Inventory store scope">
        <button
          type="button"
          aria-pressed={scope === 'mine'}
          onClick={() => setScope('mine')}
          className={cn(
            'inline-flex min-h-11 items-center rounded-lg border px-3 text-xs font-black',
            FOCUS_RING,
            scope === 'mine'
              ? 'border-blue-800/60 bg-blue-900/50 text-blue-50'
              : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-slate-200'
          )}
        >
          My store
        </button>
        <button
          type="button"
          aria-pressed={scope === 'all'}
          onClick={() => setScope('all')}
          className={cn(
            'inline-flex min-h-11 items-center rounded-lg border px-3 text-xs font-black',
            FOCUS_RING,
            scope === 'all'
              ? 'border-blue-800/60 bg-blue-900/50 text-blue-50'
              : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-slate-200'
          )}
        >
          All stores
        </button>
      </div>
      {scope === 'mine' ? (
        children
      ) : (
        <AllStoresInventoryPanel
          apiPath="/api/inventory/all-stores"
          canSwitchStore={canSwitchStore}
          switchApiPath={switchApiPath}
          onSelectStore={canSwitchStore ? selectStore : undefined}
        />
      )}
    </div>
  );
}
