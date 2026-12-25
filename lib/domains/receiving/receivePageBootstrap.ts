import { loadOpenInvoiceScan } from '@/lib/domains/receiving/openInvoiceScanStore';
import type { RestoredInvoiceScan } from '@/lib/domains/receiving/openInvoiceScan';
import {
  listReceivingDeliveryLogs,
  type ReceivingDeliveryListResult,
} from '@/lib/domains/receiving/receivingDeliveries';
import { getOperationalStoreForRequest } from '@/lib/domains/stores/operationalStoreScope';

export interface ReceivePageBootstrap {
  initial: ReceivingDeliveryListResult;
  openScan: RestoredInvoiceScan | null;
}

/** Posted delivery history + any open invoice scan for the clerk (one parallel round-trip). */
export async function loadReceivePageBootstrap(staffId: string): Promise<ReceivePageBootstrap> {
  const scope = await getOperationalStoreForRequest();
  const [initial, openScan] = await Promise.all([
    listReceivingDeliveryLogs(undefined, scope.multiStore ? scope : undefined),
    loadOpenInvoiceScan(staffId),
  ]);
  return { initial, openScan };
}