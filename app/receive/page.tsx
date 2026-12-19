import { Suspense } from 'react';
import { ReceiveScreen, ReceiveScreenSkeleton } from '@/components/features/receive/ReceiveScreen';
import { guardFreshPage } from '@/lib/auth/pageGuard';
import { loadReceivePageBootstrapRsc } from '@/lib/domains/serverDataCache';
import { listSuppliers } from '@/lib/domains/suppliers/suppliers';

export const dynamic = 'force-dynamic';

async function LiveReceive({ actorId }: { actorId: string }) {
  const [{ initial, openScan }, suppliers] = await Promise.all([
    loadReceivePageBootstrapRsc(actorId),
    listSuppliers(),
  ]);
  return <ReceiveScreen initial={initial} openScan={openScan} initialSuppliers={suppliers} />;
}

export default async function ReceivePage() {
  const actor = await guardFreshPage('/receive');
  return (
    <Suspense fallback={<ReceiveScreenSkeleton />}>
      <LiveReceive actorId={actor.id} />
    </Suspense>
  );
}