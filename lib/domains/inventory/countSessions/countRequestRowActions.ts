import type { CountRequestStatus } from '@prisma/client';

export type CountRequestRowAction = 'start' | 'resume';

/** Resume only when a linked draft exists; Start for OPEN/STARTED without one. */
export function countRequestRowPrimaryAction(request: {
  status: CountRequestStatus;
  linkedDraftSessionId: string | null;
}): CountRequestRowAction | null {
  if (request.linkedDraftSessionId) return 'resume';
  if (request.status === 'OPEN' || request.status === 'STARTED') return 'start';
  return null;
}

export function countRequestShowCancel(request: {
  status: CountRequestStatus;
  linkedDraftSessionId: string | null;
}): boolean {
  return request.status === 'OPEN' && !request.linkedDraftSessionId;
}