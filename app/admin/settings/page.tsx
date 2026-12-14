import { Suspense } from 'react';
import Link from 'next/link';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { SettingsForm } from '@/components/features/admin/AccountPage';
import { UserManagementTable } from '@/components/features/admin/UserManagementTable';
import { LabelSettingsEntryCard } from '@/components/features/admin/LabelSettingsEntryCard';
import { PosConnectionEntryCard } from '@/components/features/admin/PosConnectionEntryCard';
import { UnitsCatalogPanel } from '@/components/features/admin/UnitsCatalogPanel';
import { ProfileForm } from '@/components/features/profile/PersonalProfile';
import { FreshSessionSync } from '@/components/auth/FreshSessionSync';
import { guardFreshPage } from '@/lib/auth/pageGuard';
import { getPlatformSettings } from '@/lib/domains/stats/platformSettings';
import { PageIntro } from '@/components/layout/PageIntro';
import { PageMain } from '@/components/ui/layout';
import { CollapsibleSection } from '@/components/ui/CollapsibleSection';
import { isLabelPrintingEnabled } from '@/lib/config/featureFlags';

export const dynamic = 'force-dynamic';

async function LiveSettings() {
  await guardFreshPage('/admin/settings');
  const settings = await getPlatformSettings();
  return <SettingsForm settings={settings} layout="page" />;
}

export default async function AdminStoreSettingsPage() {
  const user = await guardFreshPage('/admin/settings');
  return (
    <PageMain>
      <FreshSessionSync user={user} />
      <Link
        href="/admin"
        prefetch={false}
        className="mb-4 inline-flex min-h-11 items-center gap-1.5 text-xs font-bold text-slate-400 transition hover:text-slate-200"
      >
        <ArrowLeft className="h-3.5 w-3.5" />
        Back to Admin dashboard
      </Link>
      <PageIntro
        step="Settings"
        title="Store"
        description="Waste goal, pull window, production scrap and labor, receiving alerts, and the staff roster. Purchase orders open from the Orders section on this page."
      />
      <Suspense fallback={<SettingsForm settings={null} layout="page" />}>
        <LiveSettings />
      </Suspense>

      {isLabelPrintingEnabled() ? (
        <CollapsibleSection
          title="Labels"
          description="Tag size, fields, store logo — deli production printing (Toronto, CAD)."
          keepMounted
          sectionId="labels"
          className="mt-4 [&_section]:mt-0 [&_section]:scroll-mt-0 [&_section]:rounded-none [&_section]:border-0 [&_section]:bg-transparent [&_section]:p-0"
        >
          <LabelSettingsEntryCard />
        </CollapsibleSection>
      ) : null}

      <CollapsibleSection
        title="Connect your POS"
        description="Square sync for daily sales (Toronto, CAD). Sales CSV stays available as a fallback."
        keepMounted
        sectionId="pos"
        className="mt-4 [&_section]:mt-0 [&_section]:scroll-mt-0 [&_section]:rounded-none [&_section]:border-0 [&_section]:bg-transparent [&_section]:p-0"
      >
        <PosConnectionEntryCard />
      </CollapsibleSection>

      <CollapsibleSection
        title="Unit catalog"
        description="Receiving, pricing, and invoice pickers share this list."
        keepMounted
        className="mt-4 [&_[aria-label='Unit catalog']]:border-0 [&_[aria-label='Unit catalog']]:bg-transparent [&_[aria-label='Unit catalog']]:p-0 [&_[aria-label='Unit catalog']]:shadow-none"
      >
        <UnitsCatalogPanel />
      </CollapsibleSection>

      <div id="orders" className="mt-4 scroll-mt-24">
        <CollapsibleSection
          title="Orders"
          description="Purchase orders used to sit under More. Open the order list, or start one from an Overview alert."
          keepMounted
          sectionId="orders"
        >
          <Link
            href="/orders"
            prefetch={false}
            className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-emerald-400 px-4 text-sm font-black text-slate-950"
          >
            Open orders
            <ArrowRight className="h-4 w-4" />
          </Link>
        </CollapsibleSection>
      </div>

      <div id="staff" className="mt-4 scroll-mt-24">
        <CollapsibleSection
          title="Staff"
          description="Team roster and permissions. Managers only."
          keepMounted
          sectionId="staff"
        >
          <UserManagementTable embedded hideHeader />
        </CollapsibleSection>
      </div>

      <div id="profile" className="mt-4 scroll-mt-24">
        <CollapsibleSection
          title="Personal profile"
          description="Your name and email."
          keepMounted
          sectionId="profile"
        >
          <ProfileForm />
        </CollapsibleSection>
      </div>
    </PageMain>
  );
}
