'use client';

import { usePathname } from 'next/navigation';
import { useRole } from '@/components/auth/RoleProvider';
import { AppShell } from '@/components/layout/AppShell';
import { shouldShowAppShell } from '@/lib/navigation/appChrome';

/** Keeps the app shell mounted across segment layout loads (root layout boundary). */
export function PersistentAppChrome({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { activeUser } = useRole();
  const signedIn = activeUser != null;

  if (shouldShowAppShell(pathname, signedIn)) {
    return <AppShell>{children}</AppShell>;
  }

  return <>{children}</>;
}