import assert from 'node:assert/strict';
import test from 'node:test';
import { sendStaffSetupEmail } from '@/lib/auth/staffSetupEmail';

test('sendStaffSetupEmail returns sent:false without RESEND_API_KEY and does not throw', async () => {
  const previous = process.env.RESEND_API_KEY;
  delete process.env.RESEND_API_KEY;
  try {
    const result = await sendStaffSetupEmail({
      to: 'clerk@freshloop.test',
      name: 'Clerk',
      setupUrl: 'https://app.test/reset-password?email=clerk%40freshloop.test&token=abc',
    });
    assert.deepEqual(result, { sent: false });
  } finally {
    if (previous === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = previous;
  }
});