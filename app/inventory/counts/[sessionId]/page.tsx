import { CountSessionWorkspace } from '@/components/features/inventory/CountSessionWorkspace';
import { FreshSessionSync } from '@/components/auth/FreshSessionSync';
import { guardFreshPage } from '@/lib/auth/pageGuard';

export const dynamic = 'force-dynamic';

export default async function CountSessionPage({
  params,
}: {
  params: Promise<{ sessionId: string }>;
}) {
  const user = await guardFreshPage('/inventory/counts');
  const { sessionId } = await params;
  return (
    <>
      <FreshSessionSync user={user} />
      <CountSessionWorkspace sessionId={sessionId} role={user.role} />
    </>
  );
}