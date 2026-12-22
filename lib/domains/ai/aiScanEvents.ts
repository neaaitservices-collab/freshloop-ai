import { prisma } from '@/lib/db/prisma';
import { logServerError } from '@/lib/domains/ai/apiError';

export type AiScanUsage = {
  promptTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
};

export type AiScanEventInput = {
  feature: string;
  userId: string | null;
  model: string | null;
  status: string;
  pageCount: number | null;
  promptTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
  latencyMs: number;
  errorName: string | null;
};

export function geminiUsageFromMetadata(meta: unknown): AiScanUsage {
  const empty: AiScanUsage = { promptTokens: null, outputTokens: null, totalTokens: null };
  if (!meta || typeof meta !== 'object') return empty;
  const record = meta as Record<string, unknown>;
  const prompt =
    typeof record.promptTokenCount === 'number' && Number.isFinite(record.promptTokenCount)
      ? record.promptTokenCount
      : null;
  const output =
    typeof record.candidatesTokenCount === 'number' && Number.isFinite(record.candidatesTokenCount)
      ? record.candidatesTokenCount
      : null;
  const total =
    typeof record.totalTokenCount === 'number' && Number.isFinite(record.totalTokenCount)
      ? record.totalTokenCount
      : null;
  return { promptTokens: prompt, outputTokens: output, totalTokens: total };
}

export async function recordAiScanEvent(input: AiScanEventInput): Promise<void> {
  try {
    await prisma.aiScanEvent.create({
      data: {
        feature: input.feature,
        userId: input.userId,
        model: input.model,
        status: input.status,
        pageCount: input.pageCount,
        promptTokens: input.promptTokens,
        outputTokens: input.outputTokens,
        totalTokens: input.totalTokens,
        latencyMs: input.latencyMs,
        errorName: input.errorName,
      },
    });
  } catch (error) {
    logServerError('ai-scan-events', error);
  }
}