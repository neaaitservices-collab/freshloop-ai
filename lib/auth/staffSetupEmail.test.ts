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

test('sendStaffSetupEmail escapes HTML in the html body', async () => {
  const previousKey = process.env.RESEND_API_KEY;
  const previousFetch = globalThis.fetch;
  let capturedHtml = '';

  process.env.RESEND_API_KEY = 're_test_key';
  globalThis.fetch = (async (_input, init) => {
    const body = JSON.parse(String(init?.body)) as { html?: string };
    capturedHtml = body.html ?? '';
    return new Response('{}', { status: 200 });
  }) as typeof fetch;

  try {
    await sendStaffSetupEmail({
      to: 'clerk@freshloop.test',
      name: '<script>alert(1)</script>',
      setupUrl: 'https://app.test/reset?x="1"',
    });
    assert.match(capturedHtml, /Hi &lt;script&gt;alert\(1\)&lt;\/script&gt;/);
    assert.doesNotMatch(capturedHtml, /<script>alert/);
    assert.match(capturedHtml, /href="https:\/\/app\.test\/reset\?x=&quot;1&quot;"/);
  } finally {
    globalThis.fetch = previousFetch;
    if (previousKey === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = previousKey;
  }
});