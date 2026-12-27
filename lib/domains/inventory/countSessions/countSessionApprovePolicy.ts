import type { RoleName } from '@/lib/utils/roles';

export class CountApprovalForbiddenError extends Error {
  readonly code = 'COUNT_SELF_APPROVE';
  readonly statusCode = 403;

  constructor(message: string) {
    super(message);
    this.name = 'CountApprovalForbiddenError';
  }
}

export function assertMayApproveCountSession(input: {
  actorId: string;
  actorRole: RoleName;
  submittedBy: string | null;
  counterIds: readonly string[];
}): void {
  if (input.actorRole === 'ADMIN') return;
  if (input.submittedBy != null && input.submittedBy === input.actorId) {
    throw new CountApprovalForbiddenError('You cannot approve a count you submitted.');
  }
  if (input.counterIds.includes(input.actorId)) {
    throw new CountApprovalForbiddenError('You cannot approve a count you helped count.');
  }
}