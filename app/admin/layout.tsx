import { AdminSectionHeader } from '@/components/features/admin/AdminSectionHeader';
import { AdminStoreSwitcher } from '@/components/features/admin/AdminStoreSwitcher';
import {
  AdminStoreScopedContent,
  AdminStoreSwitchProvider,
  type AdminStoreSwitchInitial,
} from '@/components/features/admin/AdminStoreSwitchProvider';
import ProtectedShell from '@/components/layout/ProtectedShell';
import { isMultiStoreFeatureEnabled } from '@/lib/config/featureFlags';
import { getSessionUser } from '@/lib/auth/session';
import { getActiveStoreForRequest } from '@/lib/domains/stores/activeStore';
import { listStores } from '@/lib/domains/stores/storeAdmin';
import {
  getStatsStoreScopeForRequest,
  statsScopeResponseValue,
} from '@/lib/domains/stores/statsStoreScope';

export const dynamic = 'force-dynamic';

async function loadAdminStoreSwitchInitial(): Promise<AdminStoreSwitchInitial | undefined> {
  try {
    const sessionUser = await getSessionUser();
    const role = sessionUser?.role ?? null;
    if (role !== 'ADMIN') {
      return {
        stores: [],
        activeStoreId: null,
        statsScope: 'default',
        isAdmin: false,
      };
    }

    const [storeRows, , scope] = await Promise.all([
      listStores(),
      getActiveStoreForRequest(),
      getStatsStoreScopeForRequest(),
    ]);
    const statsScope = statsScopeResponseValue(scope);
    const activeStoreId = statsScope === 'all' ? null : statsScope;

    return {
      stores: storeRows.map((row) => ({ id: row.id, name: row.name })),
      activeStoreId,
      statsScope,
      isAdmin: true,
    };
  } catch {
    return undefined;
  }
}

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const initial = await loadAdminStoreSwitchInitial();
  const scopeKey = initial?.isAdmin ? initial.statsScope : 'default';

  return (
    <ProtectedShell>
      <AdminStoreSwitchProvider initial={initial}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <AdminSectionHeader />
          <AdminStoreSwitcher initial={initial} multiStoreFeatureEnabled={isMultiStoreFeatureEnabled()} />
        </div>
        <AdminStoreScopedContent scopeKey={scopeKey}>{children}</AdminStoreScopedContent>
      </AdminStoreSwitchProvider>
    </ProtectedShell>
  );
}