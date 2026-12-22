'use client';

import { useEffect, useRef } from 'react';

export function shouldRefreshOnReturn(
  lastAt: number,
  now: number,
  minIntervalMs: number
): boolean {
  return now - lastAt >= minIntervalMs;
}

export function useRefreshOnReturn(onReturn: () => void, minIntervalMs = 5000): void {
  const lastAtRef = useRef(0);
  const onReturnRef = useRef(onReturn);
  onReturnRef.current = onReturn;

  useEffect(() => {
    const maybeRun = () => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      const now = Date.now();
      if (!shouldRefreshOnReturn(lastAtRef.current, now, minIntervalMs)) return;
      lastAtRef.current = now;
      onReturnRef.current();
    };

    window.addEventListener('focus', maybeRun);
    document.addEventListener('visibilitychange', maybeRun);
    return () => {
      window.removeEventListener('focus', maybeRun);
      document.removeEventListener('visibilitychange', maybeRun);
    };
  }, [minIntervalMs]);
}