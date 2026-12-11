import { timingSafeEqual } from 'node:crypto';

export function cronAuthorized(header: string | null, secret: string): boolean {
  const expected = Buffer.from(`Bearer ${secret}`);
  const actual = Buffer.from(header ?? '');
  if (expected.length !== actual.length) return false;
  return timingSafeEqual(expected, actual);
}