import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

test('forgot-password footer mentions RESEND only under NODE_ENV development guard', () => {
  const page = readFileSync('app/forgot-password/page.tsx', 'utf8');
  assert.match(page, /process\.env\.NODE_ENV === 'development'/);
  assert.match(page, /RESEND_API_KEY/);
  const devGuard = page.indexOf("process.env.NODE_ENV === 'development'");
  const resend = page.indexOf('RESEND_API_KEY');
  assert.ok(devGuard >= 0 && resend > devGuard, 'RESEND footer should be inside the development guard');
});