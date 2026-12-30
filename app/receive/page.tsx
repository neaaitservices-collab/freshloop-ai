import Link from 'next/link';
import { Suspense } from 'react';
import { ReceiveScreen, ReceiveScreenSkeleton } from '@/components/features/receive/ReceiveScreen';
import { canVisitWithEffectiveRoles } from '@/lib/auth/effectiveRoles';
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
  const showSavedInvoices = canVisitWithEffectiveRoles(actor, '/admin/invoices');
  return (
    <>
      {showSavedInvoices ? (
        <div className="mx-auto w-full min-w-0 max-w-7xl px-3 pb-2 sm:px-6">
          <Link
            href="/admin/invoices"
            prefetch={false}
            className="inline-flex min-h-11 items-center text-xs font-bold text-emerald-300 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400"
          >
            Saved invoices
          </Link>
        </div>
      ) : null}
      <Suspense fallback={<ReceiveScreenSkeleton />}>
        <LiveReceive actorId={actor.id} />
      </Suspense>
    </>
  );
}
