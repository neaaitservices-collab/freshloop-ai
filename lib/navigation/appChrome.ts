import { isPublicPage } from '@/lib/auth/pageAccess';

const APP_SHELL_PREFIXES = [
  '/admin',
  '/receive',
  '/inventory',
  '/production',
  '/orders',
  '/operations',
  '/kitchen',
  '/profile',
] as const;

const REDIRECT_ONLY_PATHS = new Set(['/', '/dashboard', '/floor', '/recipes', '/rescue']);

export function normalizeAppPathname(pathname: string | null): string {
  if (!pathname) return '';
  const withoutQuery = pathname.split('?')[0];
  const trimmed = withoutQuery.replace(/\/+$/, '');
  return trimmed.length > 0 ? trimmed : '/';
}

function matchesPrefix(path: string, prefix: string): boolean {
  return path === prefix || path.startsWith(`${prefix}/`);
}

function isAppShellRoute(path: string): boolean {
  return APP_SHELL_PREFIXES.some((prefix) => matchesPrefix(path, prefix));
}

export function shouldShowAppShell(pathname: string | null, signedIn: boolean): boolean {
  if (!signedIn) return false;
  const path = normalizeAppPathname(pathname);
  if (!path.startsWith('/')) return false;
  if (isPublicPage(path)) return false;
  if (REDIRECT_ONLY_PATHS.has(path)) return false;
  return isAppShellRoute(path);
}

export type AdminHeaderMode = {
  show: boolean;
  dateFilter: boolean;
  titleTag: 'h1' | 'p';
};

const ADMIN_TAB_PATHS = new Set([
  '/admin/suppliers',
  '/admin/departments',
  '/admin/sales-import',
  '/admin/invoices',
]);

function isAdminInvoiceDetail(path: string): boolean {
  if (!path.startsWith('/admin/invoices/')) return false;
  const rest = path.slice('/admin/invoices/'.length);
  return rest.length > 0 && !rest.includes('/');
}

export function adminHeaderMode(pathname: string): AdminHeaderMode {
  const path = normalizeAppPathname(pathname);
  const hidden: AdminHeaderMode = { show: false, dateFilter: false, titleTag: 'p' };
  if (!matchesPrefix(path, '/admin')) return hidden;
  if (matchesPrefix(path, '/admin/settings')) return hidden;

  if (path === '/admin') {
    return { show: true, dateFilter: true, titleTag: 'h1' };
  }
  if (ADMIN_TAB_PATHS.has(path) || isAdminInvoiceDetail(path)) {
    return { show: true, dateFilter: false, titleTag: 'p' };
  }
  return hidden;
}