/**
 * Times domain loaders backing main page/API paths.
 * Usage:
 *   node --import ./lib/testing/loadTestEnv.mjs --import tsx --import ./lib/testing/register-server-only.mjs scripts/benchmark-page-loaders.mjs
 */
import { performance } from 'node:perf_hooks';

async function measure(label, fn) {
  const start = performance.now();
  await fn();
  return { label, ms: Math.round(performance.now() - start) };
}

async function main() {
  const { getAdminStoreStatsBundle } = await import('../lib/domains/stats/storeStats.ts');
  const { getStockLevels } = await import('../lib/domains/inventory/stock.ts');
  const { getBuyListLevelsWithForecast } = await import('../lib/domains/inventory/buyListLevels.ts');
  const { adminDashboardWindow } = await import('../lib/domains/stats/adminDashboardWindow.ts');

  const window = adminDashboardWindow();
  const rows = [];
  rows.push(
    await measure('Admin | GET /api/admin/stats', () => getAdminStoreStatsBundle(window.range))
  );

  const { listReceivingDeliveryLogs } = await import(
    '../lib/domains/receiving/receivingDeliveries.ts'
  );
  const receiveLabel = 'Receive | GET /api/receiving-logs';
  if (process.env.RECEIVE_MODE === 'sequential') {
    const { loadOpenInvoiceScan } = await import(
      '../lib/domains/receiving/openInvoiceScanStore.ts'
    );
    rows.push(
      await measure(receiveLabel, async () => {
        await listReceivingDeliveryLogs();
        await loadOpenInvoiceScan('bench-staff');
      })
    );
  } else {
    try {
      const { loadReceivePageBootstrap } = await import(
        '../lib/domains/receiving/receivePageBootstrap.ts'
      );
      rows.push(
        await measure(receiveLabel, () => loadReceivePageBootstrap('bench-staff'))
      );
    } catch {
      rows.push(await measure(receiveLabel, () => listReceivingDeliveryLogs()));
    }
  }

  rows.push(
    await measure('Inventory | GET /api/inventory/levels', () => getStockLevels())
  );
  rows.push(
    await measure('Orders | GET /api/orders/buy-list', () => getBuyListLevelsWithForecast())
  );
  console.log(JSON.stringify(rows));
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});