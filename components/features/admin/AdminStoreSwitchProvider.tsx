'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  useTransition,
  type ReactNode,
} from 'react';
import { useRouter } from 'next/navigation';

export type AdminStoreSwitchInitial = {
  stores: { id: string; name: string }[];
  activeStoreId: string | null;
  statsScope: string;
  isAdmin: boolean;
};

type AdminStoreSwitchContextValue = {
  switchStore: (storeId: string) => Promise<boolean>;
  isSwitching: boolean;
  error: string | null;
  clearError: () => void;
};

const AdminStoreSwitchContext = createContext<AdminStoreSwitchContextValue | null>(null);

export function useAdminStoreSwitch(): AdminStoreSwitchContextValue | null {
  return useContext(AdminStoreSwitchContext);
}

export function AdminStoreSwitchProvider({
  initial,
  children,
}: {
  initial?: AdminStoreSwitchInitial;
  children: ReactNode;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [statsScope, setStatsScope] = useState(() => initial?.statsScope ?? 'all');
  const [phase, setPhase] = useState<'idle' | 'posting' | 'refreshing'>('idle');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (initial?.statsScope != null) {
      setStatsScope(initial.statsScope);
    }
  }, [initial?.statsScope]);

  useEffect(() => {
    if (phase === 'refreshing' && !isPending) {
      setPhase('idle');
    }
  }, [phase, isPending]);

  const isSwitching = phase !== 'idle' || isPending;

  const clearError = useCallback(() => setError(null), []);

  const switchStore = useCallback(
    async (storeId: string): Promise<boolean> => {
      if (isSwitching) return false;
      const current = statsScope;
      if (storeId === current) return true;

      setPhase('posting');
      setError(null);

      try {
        const res = await fetch('/api/admin/stores/active', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ storeId }),
        });
        if (!res.ok) {
          setPhase('idle');
          setError('Could not switch store. Try again.');
          return false;
        }
        setStatsScope(storeId);
        setPhase('refreshing');
        startTransition(() => {
          router.refresh();
        });
        return true;
      } catch {
        setPhase('idle');
        setError('Could not switch store. Try again.');
        return false;
      }
    },
    [isSwitching, router, statsScope, startTransition]
  );

  const value = useMemo(
    () => ({ switchStore, isSwitching, error, clearError }),
    [switchStore, isSwitching, error, clearError]
  );

  return (
    <AdminStoreSwitchContext.Provider value={value}>{children}</AdminStoreSwitchContext.Provider>
  );
}

export function AdminStoreScopedContent({
  scopeKey,
  children,
}: {
  scopeKey: string;
  children: ReactNode;
}) {
  const ctx = useAdminStoreSwitch();
  const switching = ctx?.isSwitching ?? false;

  return (
    <div
      key={scopeKey}
      aria-busy={switching || undefined}
      className={switching ? 'opacity-60 transition-opacity' : 'transition-opacity'}
    >
      {children}
    </div>
  );
}