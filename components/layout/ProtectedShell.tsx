import { FreshSessionSync } from '@/components/auth/FreshSessionSync';
import { guardFreshPage } from '@/lib/auth/pageGuard';

/** Segment auth guard; chrome lives in root layout via PersistentAppChrome. */
export default async function ProtectedShell({ children }: { children: React.ReactNode }) {
  const user = await guardFreshPage();
  return (
    <>
      <FreshSessionSync user={user} />
      {children}
    </>
  );
}
