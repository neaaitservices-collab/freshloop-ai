function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function getHiddenAdminEmails(): Set<string> {
  const raw = process.env.HIDDEN_ADMIN_EMAILS;
  if (raw === undefined || raw === null) return new Set();
  const emails = raw
    .split(',')
    .map((part) => normalizeEmail(part))
    .filter((part) => part.length > 0);
  return new Set(emails);
}

export function isHiddenAdminEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  return getHiddenAdminEmails().has(normalizeEmail(email));
}

export function canViewOrManageHiddenAdmin(
  actor: { email?: string | null },
  target: { email?: string | null }
): boolean {
  if (!isHiddenAdminEmail(target.email)) return true;
  const actorEmail = actor.email;
  const targetEmail = target.email;
  if (!actorEmail || !targetEmail) return false;
  return normalizeEmail(actorEmail) === normalizeEmail(targetEmail);
}