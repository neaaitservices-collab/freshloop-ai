import { Suspense } from 'react';
import { FloorTransferPage } from '@/components/features/inventory/FloorTransferPage';
import { FreshSessionSync } from '@/components/auth/FreshSessionSync';
import { guardFreshPage } from '@/lib/auth/pageGuard';
import {
  normalizePullSensitivityDays,
} from '@/lib/domains/inventory/pullSensitivity';
import { PLATFORM_DEFAULTS } from '@/lib/domains/stats/platformSettings';
import { listPendingProductionTransfersForCurrentStore } from '@/lib/domains/inventory/productionDepartmentTransfers';
import { getPlatformSettingsRsc, getStockLevelsRsc } from '@/lib/domains/serverDataCache';

export const dynamic = 'force-dynamic';

const skeletonPullDays = normalizePullSensitivityDays(PLATFORM_DEFAULTS.pullSensitivityDays);

async function LiveFloor({ settingsPromise }: { settingsPromise: ReturnType<typeof getPlatformSettingsRsc> }) {
  await guardFreshPage('/inventory/floor');
  const [settings, levels, initialPendingTransfers] = await Promise.all([
    settingsPromise,
    getStockLevelsRsc(),
    listPendingProductionTransfersForCurrentStore(),
  ]);
  const storePullDays = normalizePullSensitivityDays(settings.pullSensitivityDays);
  return (
    <FloorTransferPage
      levels={levels}
      storePullDays={storePullDays}
      initialPendingTransfers={initialPendingTransfers}
    />
  );
}

export default async function InventoryFloorPage() {
  const user = await guardFreshPage('/inventory/floor');
  const settingsPromise = getPlatformSettingsRsc();
  return (
    <>
      <FreshSessionSync user={user} />
      <Suspense
        fallback={
          <FloorTransferPage levels={null} storePullDays={skeletonPullDays} initialPendingTransfers={[]} />
        }
      >
        <LiveFloor settingsPromise={settingsPromise} />
      </Suspense>
    </>
  );
}