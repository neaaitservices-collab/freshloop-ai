import type { RoleName } from '@/lib/utils/roles';

export class CountApprovalForbiddenError extends Error {
  readonly code = 'COUNT_SELF_APPROVE';
  readonly statusCode = 403;

  constructor(message: string) {
    super(message);
    this.name = 'CountApprovalForbiddenError';
  }
}

export function countApprovalBlockReason(input: {
  actorId: string;
  actorRole: RoleName;
  submittedBy: string | null;
  counterIds: readonly string[];
}): string | null {
  if (input.actorRole === 'ADMIN') return null;
  if (input.submittedBy != null && input.submittedBy === input.actorId) {
    return 'You cannot approve a count you submitted.';
  }
  if (input.counterIds.includes(input.actorId)) {
    return 'You cannot approve a count you helped count.';
  }
  return null;
}

export function assertMayApproveCountSession(input: {
  actorId: string;
  actorRole: RoleName;
  submittedBy: string | null;
  counterIds: readonly string[];
}): void {
  const reason = countApprovalBlockReason(input);
  if (reason != null) {
    throw new CountApprovalForbiddenError(reason);
  }
}