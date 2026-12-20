'use client';

import React from 'react';
import { CountBanner } from '@/components/features/inventory/CountBanner';
import { Navigation } from '@/components/layout/Navigation';

export function AppShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col bg-slate-950 text-slate-100 md:flex-row">
      <Navigation />
      <div className="flex min-w-0 flex-1 flex-col pb-[var(--freshloop-mobile-nav-h)] md:pb-0">
        <CountBanner />
        {children}
      </div>
    </div>
  );
}