import { AsyncLocalStorage } from 'node:async_hooks';

export type AiScanContext = {
  feature: 'invoice_ocr' | 'price_list_ocr';
  userId: string | null;
  pageCount: number | null;
};

const storage = new AsyncLocalStorage<AiScanContext>();

export function runWithAiScanContext<T>(context: AiScanContext, fn: () => Promise<T>): Promise<T> {
  return storage.run({ ...context }, fn);
}

export function getAiScanContext(): AiScanContext | undefined {
  return storage.getStore();
}

export function setAiScanPageCount(pageCount: number | null): void {
  const current = storage.getStore();
  if (!current) return;
  current.pageCount = pageCount;
}