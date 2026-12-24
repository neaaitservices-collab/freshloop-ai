/** Apply only the response from the latest refreshPending request. */
export function shouldApplyPendingDraftRefresh(latestId: number, responseId: number): boolean {
  return responseId === latestId;
}

export function nextPendingDraftRefreshId(current: number): number {
  return current + 1;
}