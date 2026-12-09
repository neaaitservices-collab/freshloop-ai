import { Suspense } from 'react';
import { ReceiveScreen, ReceiveScreenSkeleton } from '@/components/features/receive/ReceiveScreen';
import { guardFreshPage } from '@/lib/auth/pageGuard';
import { loadReceivePageBootstrapRsc } from '@/lib/domains/serverDataCache';

export const dynamic = 'force-dynamic';

async function LiveReceive({ actorId }: { actorId: string }) {
  await guardFreshPage('/receive');
  const { initial, openScan } = await loadReceivePageBootstrapRsc(actorId);
  return <ReceiveScreen initial={initial} openScan={openScan} />;
}

export default async function ReceivePage() {
  const actor = await guardFreshPage('/receive');
  return (
    <Suspense fallback={<ReceiveScreenSkeleton />}>
      <LiveReceive actorId={actor.id} />
    </Suspense>
  );
}