export function manufacturingBatchReferenceId(operationId: string): string {
  return `MFG-${operationId.trim()}`;
}