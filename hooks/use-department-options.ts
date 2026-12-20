'use client';

import { useEffect, useState } from 'react';
import {
  enumDepartmentOptions,
  type DepartmentOption,
} from '@/lib/domains/catalog/departmentRef';

let cachedOptions: DepartmentOption[] | null = null;
let cachedNames: Map<string, string> | null = null;
let inflight: Promise<DepartmentOption[] | null> | null = null;

function namesFromOptions(options: DepartmentOption[]): Map<string, string> {
  return new Map(options.map((row) => [row.code, row.name]));
}

function loadClientDepartmentOptions(): Promise<DepartmentOption[] | null> {
  if (cachedOptions) return Promise.resolve(cachedOptions);
  if (!inflight) {
    inflight = fetch('/api/departments', { cache: 'no-store' })
      .then(async (response) => {
        if (!response.ok) return null;
        const json = (await response.json()) as {
          success?: boolean;
          departments?: DepartmentOption[];
          names?: Record<string, string>;
        };
        if (!json.success || !Array.isArray(json.departments) || json.departments.length === 0) {
          return null;
        }
        cachedOptions = json.departments;
        if (json.names && typeof json.names === 'object') {
          cachedNames = new Map(Object.entries(json.names));
        } else {
          cachedNames = namesFromOptions(json.departments);
        }
        return json.departments;
      })
      .catch(() => null)
      .finally(() => {
        inflight = null;
      });
  }
  return inflight;
}

export function invalidateDepartmentOptions(): void {
  cachedOptions = null;
  cachedNames = null;
  inflight = null;
}

/** Table-backed department list. Starts on the enum labels if the request fails or the table is empty. */
export function useDepartmentOptions(): DepartmentOption[] {
  const [options, setOptions] = useState<DepartmentOption[]>(() => enumDepartmentOptions());

  useEffect(() => {
    let cancelled = false;
    void loadClientDepartmentOptions().then((next) => {
      if (!cancelled && next && next.length > 0) setOptions(next);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return options;
}

/** Live display names keyed by department code. */
export function useDepartmentNames(): Map<string, string> {
  const [names, setNames] = useState<Map<string, string>>(() =>
    namesFromOptions(enumDepartmentOptions())
  );

  useEffect(() => {
    let cancelled = false;
    void loadClientDepartmentOptions().then((next) => {
      if (!cancelled && next && next.length > 0 && cachedNames) {
        setNames(new Map(cachedNames));
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return names;
}