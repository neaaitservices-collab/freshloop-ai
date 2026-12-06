import { notFound } from 'next/navigation';
import type { AdminInvoiceDetailResult } from '@/lib/domains/receiving/adminInvoiceRead';

/** A saved id with no document is a 404. An invalid id stays an error on the page. */
export function openAdminInvoiceDetail(result: AdminInvoiceDetailResult): AdminInvoiceDetailResult {
  if (result.ok && !result.invoice) notFound();
  return result;
}
