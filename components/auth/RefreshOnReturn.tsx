'use client';

import { notifyInventoryUpdated } from '@/lib/domains/inventory/inventoryEvents';
import {
  FRESHLOOP_SETTINGS_UPDATED,
} from '@/lib/domains/stats/settingsEvents';
import { useRefreshOnReturn } from '@/hooks/use-refresh-on-return';

export function RefreshOnReturn(): null {
  useRefreshOnReturn(() => {
    notifyInventoryUpdated();
    window.dispatchEvent(new Event(FRESHLOOP_SETTINGS_UPDATED));
  });
  return null;
}