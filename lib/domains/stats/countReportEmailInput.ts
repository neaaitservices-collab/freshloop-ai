import { singleSupplierEmail } from '@/components/features/orders/supplierMail';

export function normalizeCountReportEmailInput(
  value: unknown
): { ok: true; value: string | null } | { ok: false; error: string } {
  if (value == null) return { ok: true, value: null };
  if (typeof value !== 'string') return { ok: false, error: 'Enter one valid email address.' };
  const trimmed = value.trim();
  if (!trimmed) return { ok: true, value: null };
  const email = singleSupplierEmail(trimmed);
  if (!email) return { ok: false, error: 'Enter one valid email address.' };
  return { ok: true, value: email };
}