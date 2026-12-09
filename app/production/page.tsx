import { ProductionDashboard } from '@/components/features/production/ProductionDashboard';
import { guardFreshPage } from '@/lib/auth/pageGuard';
import { normalizePullSensitivityDays } from '@/lib/domains/inventory/pullSensitivity';
import { loadProductionBootstrapRsc } from '@/lib/domains/serverDataCache';
import type { ProductionBootstrapData } from '@/lib/domains/manufacturing/productionBootstrap';

export const dynamic = 'force-dynamic';

export default async function ProductionPage() {
  await guardFreshPage('/production');
  let initialBootstrap: ProductionBootstrapData | null = null;
  try {
    initialBootstrap = await loadProductionBootstrapRsc();
  } catch {
    initialBootstrap = null;
  }
  const storePullDays = normalizePullSensitivityDays(
    initialBootstrap?.storeSettings.pullSensitivityDays
  );
  return (
    <ProductionDashboard
      storePullDays={storePullDays}
      initialBootstrap={initialBootstrap}
    />
  );
}
