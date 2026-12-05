'use client';

import { useEffect, useState } from 'react';
import type { UnitPickerOption } from '@/lib/domains/receiving/units';

const FALLBACK_OPTIONS: UnitPickerOption[] = [
  { value: 'each', label: 'Each (each)', dimension: 'count' },
  { value: 'lb', label: 'Pound (lb)', dimension: 'weight' },
  { value: 'L', label: 'Liter (L)', dimension: 'volume' },
];

export function useReceivingUnitPickerOptions(): UnitPickerOption[] {
  const [options, setOptions] = useState<UnitPickerOption[]>(FALLBACK_OPTIONS);
  useEffect(() => {
    let cancelled = false;
    void fetch('/api/catalog/units', { cache: 'no-store' })
      .then(async (response) => {
        const json = (await response.json()) as {
          success?: boolean;
          options?: UnitPickerOption[];
        };
        if (!cancelled && response.ok && json.success && Array.isArray(json.options)) {
          setOptions(json.options);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);
  return options;
}