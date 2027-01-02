import { Suspense } from 'react';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { SettingsForm } from '@/components/features/admin/AccountPage';
import { UserManagementTable } from '@/components/features/admin/UserManagementTable';
import { LabelSettingsEntryCard } from '@/components/features/admin/LabelSettingsEntryCard';
import { PosConnectionEntryCard } from '@/components/features/admin/PosConnectionEntryCard';
import { UnitsCatalogPanel } from '@/components/features/admin/UnitsCatalogPanel';
import { OrderingSettingsPanel } from '@/components/features/admin/OrderingSettingsPanel';
import { SettingsGroupHeading } from '@/components/features/admin/SettingsGroupHeading';
import { ProfileForm } from '@/components/features/profile/PersonalProfile';
import { FreshSessionSync } from '@/components/auth/FreshSessionSync';
import { guardFreshPage } from '@/lib/auth/pageGuard';
import { getPlatformSettings } from '@/lib/domains/stats/platformSettings';
import { PageIntro } from '@/components/layout/PageIntro';
import { PageMain } from '@/components/ui/layout';
import { CollapsibleSection } from '@/components/ui/CollapsibleSection';
import { isLabelPrintingEnabled } from '@/lib/config/featureFlags';
import { getCallerSquareConnection } from '@/lib/domains/pos/connections';
import { isSquarePosConnected } from '@/lib/domains/pos/posEntryCardStatus';
import { isAdmin } from '@/lib/utils/roles';
import {
  settingsGroupIsVisible,
  visibleSettingsGroups,
} from '@/lib/domains/admin/settingsGroups';

export const dynamic = 'force-dynamic';

async function LiveSettings() {
  const user = await guardFreshPage('/admin/settings');
  const settings = await getPlatformSettings();
  return (
    <SettingsForm settings={settings} layout="page" canEditAdminOnly={isAdmin(user.role)} />
  );
}

async function PosConnectionSection() {
  const connection = await getCallerSquareConnection();
  const squareConnected = isSquarePosConnected(connection);
  const sectionTitle = squareConnected ? 'Square POS connected' : 'Connect your POS';
  return (
    <CollapsibleSection
      title={sectionTitle}
      description="Square sync for daily sales (Toronto, CAD) and bundles."
      keepMounted
      sectionId="pos"
      className="mt-4 [&_section]:mt-0 [&_section]:scroll-mt-0 [&_section]:rounded-none [&_section]:border-0 [&_section]:bg-transparent [&_section]:p-0"
    >
      <PosConnectionEntryCard squareConnected={squareConnected} />
    </CollapsibleSection>
  );
}

export default async function AdminStoreSettingsPage() {
  const user = await guardFreshPage('/admin/settings');
  const settingsGroups = visibleSettingsGroups({
    role: user.role,
    labelPrintingEnabled: isLabelPrintingEnabled(),
  });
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
        description="Waste goal, pull window, production scrap and labor, receiving alerts, and the staff roster."
      />
      {settingsGroupIsVisible(settingsGroups, 'STORE') ? (
        <SettingsGroupHeading label="STORE" />
      ) : null}
      <Suspense fallback={<SettingsForm settings={null} layout="page" />}>
        <LiveSettings />
      </Suspense>

      {user.role === 'ADMIN' || user.role === 'STORE_MANAGER' || user.role === 'INVENTORY_MANAGER' ? (
        <CollapsibleSection
          title="Ordering"
          description="Order forecast lookback, delivery coverage, and perishable caps."
          keepMounted
          sectionId="ordering"
          className="mt-4 [&_section]:mt-0 [&_section]:scroll-mt-0 [&_section]:rounded-none [&_section]:border-0 [&_section]:bg-transparent [&_section]:p-0"
        >
          <OrderingSettingsPanel layout="embedded" />
        </CollapsibleSection>
      ) : null}

      {settingsGroupIsVisible(settingsGroups, 'CONNECTIONS') ? (
        <SettingsGroupHeading label="CONNECTIONS" />
      ) : null}

      {isAdmin(user.role) ? (
        <Suspense
          fallback={
            <CollapsibleSection
              title="Connect your POS"
              description="Square sync for daily sales (Toronto, CAD) and bundles."
              keepMounted
              sectionId="pos"
              className="mt-4 [&_section]:mt-0 [&_section]:scroll-mt-0 [&_section]:rounded-none [&_section]:border-0 [&_section]:bg-transparent [&_section]:p-0"
            >
              <PosConnectionEntryCard />
            </CollapsibleSection>
          }
        >
          <PosConnectionSection />
        </Suspense>
      ) : null}

      {settingsGroupIsVisible(settingsGroups, 'PRODUCTS') ? (
        <SettingsGroupHeading label="PRODUCTS" />
      ) : null}

      <CollapsibleSection
        title="Unit catalog"
        description="Receiving, pricing, and invoice pickers share this list."
        keepMounted
        className="mt-4 [&_[aria-label='Unit catalog']]:border-0 [&_[aria-label='Unit catalog']]:bg-transparent [&_[aria-label='Unit catalog']]:p-0 [&_[aria-label='Unit catalog']]:shadow-none"
      >
        <UnitsCatalogPanel />
      </CollapsibleSection>

      {isAdmin(user.role) && isLabelPrintingEnabled() ? (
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

      {settingsGroupIsVisible(settingsGroups, 'PEOPLE') ? (
        <SettingsGroupHeading label="PEOPLE" />
      ) : null}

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
