import { AdminSectionHeader } from '@/components/features/admin/AdminSectionHeader';
import { AdminStoreSwitcher } from '@/components/features/admin/AdminStoreSwitcher';
import ProtectedShell from '@/components/layout/ProtectedShell';

export const dynamic = 'force-dynamic';

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return (
    <ProtectedShell>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <AdminSectionHeader />
        <AdminStoreSwitcher />
      </div>
      {children}
    </ProtectedShell>
  );
}