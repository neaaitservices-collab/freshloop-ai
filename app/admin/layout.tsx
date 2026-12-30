import { AdminSectionHeader } from '@/components/features/admin/AdminSectionHeader';
import ProtectedShell from '@/components/layout/ProtectedShell';

export const dynamic = 'force-dynamic';

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return (
    <ProtectedShell>
      <AdminSectionHeader />
      {children}
    </ProtectedShell>
  );
}
