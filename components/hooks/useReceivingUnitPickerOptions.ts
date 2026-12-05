'use client';

import { useEffect, useState } from 'react';
import type { UnitPickerOption } from '@/lib/domains/receiving/units';

type CatalogLoad = {
  options: UnitPickerOption[];
  ready: boolean;
  error: string | null;
};

let cachedOptions: UnitPickerOption[] | null = null;
let inflight: Promise<UnitPickerOption[]> | null = null;

function loadUnitOptions(): Promise<UnitPickerOption[]> {
  if (cachedOptions) return Promise.resolve(cachedOptions);
  if (!inflight) {
    inflight = fetch('/api/catalog/units', { cache: 'no-store' })
      .then(async (response) => {
        const json = (await response.json().catch(() => null)) as {
          success?: boolean;
          options?: UnitPickerOption[];
          error?: string;
        } | null;
        if (!response.ok || !json?.success || !Array.isArray(json.options) || json.options.length === 0) {
          throw new Error(
            json && typeof json.error === 'string' && json.error.trim()
              ? json.error
              : 'Unit catalog could not be loaded.'
          );
        }
        cachedOptions = json.options;
        return json.options;
      })
      .finally(() => {
        inflight = null;
      });
  }
  return inflight;
}

/** Live catalog abbreviations for pack and split pickers. One request per page. */
export function useReceivingUnitCatalog(): CatalogLoad & { retry: () => void } {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<CatalogLoad>(() =>
    cachedOptions
      ? { options: cachedOptions, ready: true, error: null }
      : { options: [], ready: false, error: null }
  );

  useEffect(() => {
    let cancelled = false;
    if (attempt > 0) cachedOptions = null;
    void loadUnitOptions()
      .then((options) => {
        if (!cancelled) setState({ options, ready: true, error: null });
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        const message = error instanceof Error && error.message.trim()
          ? error.message
          : 'Unit catalog could not be loaded.';
        setState({ options: [], ready: true, error: message });
      });
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  return {
    ...state,
    retry: () => setAttempt((current) => current + 1),
  };
}

export function useReceivingUnitPickerOptions(): UnitPickerOption[] {
  return useReceivingUnitCatalog().options;
}
