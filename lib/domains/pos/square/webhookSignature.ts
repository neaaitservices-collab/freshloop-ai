import { createHmac, timingSafeEqual } from 'node:crypto';

export function verifySquareWebhookSignature(input: {
  rawBody: string;
  signatureHeader: string | null | undefined;
  notificationUrl: string;
  signatureKey: string;
}): boolean {
  const signature = input.signatureHeader?.trim();
  if (!signature || !input.signatureKey.trim()) return false;

  const digest = createHmac('sha256', input.signatureKey)
    .update(input.notificationUrl + input.rawBody)
    .digest('base64');

  const expected = Buffer.from(digest);
  const actual = Buffer.from(signature);
  if (expected.length !== actual.length) return false;
  return timingSafeEqual(expected, actual);
}