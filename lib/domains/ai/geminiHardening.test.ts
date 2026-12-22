import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { generateContentWithFallback } from '@/lib/domains/ai/gemini';

test('generateContent uses x-goog-api-key header without key in URL', async () => {
  const previousKey = process.env.GEMINI_API_KEY;
  const previousFetch = globalThis.fetch;
  process.env.GEMINI_API_KEY = 'test-key';
  let seenUrl = '';
  let seenHeaders: Record<string, string> = {};
  globalThis.fetch = async (input, init) => {
    seenUrl = String(input);
    seenHeaders = Object.fromEntries(
      Object.entries((init?.headers as Record<string, string>) ?? {}).map(([k, v]) => [
        k.toLowerCase(),
        String(v),
      ])
    );
    return new Response(
      JSON.stringify({
        candidates: [{ content: { parts: [{ text: '{"ok":true}' }] }, finishReason: 'STOP' }],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };
  try {
    await generateContentWithFallback(
      'USER PAGE TEXT',
      { data: 'abc', mimeType: 'image/jpeg' },
      ['gemini-3.8-flash'],
      { skipModelDiscovery: true, maxModelsToTry: 1, preferRestApi: true }
    );
    assert.doesNotMatch(seenUrl, /key=/);
    assert.equal(seenUrl.includes('test-key'), false);
    assert.equal(seenHeaders['x-goog-api-key'], 'test-key');
    assert.equal(seenHeaders['content-type'], 'application/json');
  } finally {
    globalThis.fetch = previousFetch;
    if (previousKey == null) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousKey;
  }
});

test('models.list uses header auth', async () => {
  const previousKey = process.env.GEMINI_API_KEY;
  const previousFetch = globalThis.fetch;
  process.env.GEMINI_API_KEY = 'test-key';
  const urls: string[] = [];
  globalThis.fetch = async (input, _init) => {
    const url = String(input);
    urls.push(url);
    if (url.includes('/models?pageSize=100')) {
      return new Response(JSON.stringify({ models: [] }), { status: 200 });
    }
    return new Response(
      JSON.stringify({
        candidates: [{ content: { parts: [{ text: '{"ok":true}' }] }, finishReason: 'STOP' }],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };
  try {
    await generateContentWithFallback('prompt', { data: 'abc', mimeType: 'image/jpeg' }, ['gemini-3.8-flash'], {
      maxModelsToTry: 1,
      preferRestApi: true,
    });
    const listUrl = urls.find((u) => u.includes('/models?pageSize=100'));
    assert.ok(listUrl);
    assert.doesNotMatch(listUrl!, /key=/);
  } finally {
    globalThis.fetch = previousFetch;
    if (previousKey == null) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousKey;
  }
});

test('AQ token bearer fallback never puts token in URL', async () => {
  const previousKey = process.env.GEMINI_API_KEY;
  const previousFetch = globalThis.fetch;
  process.env.GEMINI_API_KEY = 'AQ.test-token';
  const calls: Array<{ url: string; headers: Record<string, string> }> = [];
  let n = 0;
  globalThis.fetch = async (input, init) => {
    n += 1;
    const headers = Object.fromEntries(
      Object.entries((init?.headers as Record<string, string>) ?? {}).map(([k, v]) => [
        k.toLowerCase(),
        String(v),
      ])
    );
    calls.push({ url: String(input), headers });
    if (n === 1) {
      return new Response('unauthorized', { status: 401 });
    }
    return new Response(
      JSON.stringify({
        candidates: [{ content: { parts: [{ text: '{"ok":true}' }] }, finishReason: 'STOP' }],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };
  try {
    await generateContentWithFallback('p', { data: 'abc', mimeType: 'image/jpeg' }, ['gemini-3.8-flash'], {
      skipModelDiscovery: true,
      maxModelsToTry: 1,
      preferRestApi: true,
    });
    const second = calls[1];
    assert.ok(second);
    assert.equal(second.headers.authorization, 'Bearer AQ.test-token');
    assert.equal(second.headers['x-goog-api-key'], undefined);
    for (const call of calls) {
      assert.equal(call.url.includes('AQ.test-token'), false);
      assert.doesNotMatch(call.url, /key=/);
    }
  } finally {
    globalThis.fetch = previousFetch;
    if (previousKey == null) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousKey;
  }
});

test('failure bodies redact API key from errors and logs', async () => {
  const previousKey = process.env.GEMINI_API_KEY;
  const previousFetch = globalThis.fetch;
  const logs: string[] = [];
  const previousWarn = console.warn;
  const previousError = console.error;
  console.warn = (...args: unknown[]) => logs.push(args.map(String).join(' '));
  console.error = (...args: unknown[]) => logs.push(args.map(String).join(' '));
  process.env.GEMINI_API_KEY = 'test-key';
  globalThis.fetch = async () =>
    new Response(
      JSON.stringify({
        error: { status: 'INVALID_ARGUMENT', message: 'bad key test-key' },
      }),
      { status: 400, headers: { 'Content-Type': 'application/json' } }
    );
  try {
    let message = '';
    try {
      await generateContentWithFallback('p', { data: 'abc', mimeType: 'image/jpeg' }, ['gemini-3.8-flash'], {
        skipModelDiscovery: true,
        maxModelsToTry: 1,
        preferRestApi: true,
      });
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    assert.ok(message.length > 0);
    assert.equal(message.includes('test-key'), false);
    assert.equal(logs.some((line) => line.includes('test-key')), false);
  } finally {
    globalThis.fetch = previousFetch;
    console.warn = previousWarn;
    console.error = previousError;
    if (previousKey == null) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousKey;
  }
});

test('systemInstruction is native and separate from user turn', async () => {
  const previousKey = process.env.GEMINI_API_KEY;
  const previousFetch = globalThis.fetch;
  process.env.GEMINI_API_KEY = 'test-key';
  let bodyText = '';
  globalThis.fetch = async (_input, init) => {
    bodyText = String(init?.body);
    return new Response(
      JSON.stringify({
        candidates: [{ content: { parts: [{ text: '{"ok":true}' }] }, finishReason: 'STOP' }],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };
  try {
    await generateContentWithFallback(
      'USER PAGE TEXT',
      { data: 'abc', mimeType: 'image/jpeg' },
      ['gemini-3.8-flash'],
      {
        skipModelDiscovery: true,
        maxModelsToTry: 1,
        preferRestApi: true,
        systemInstruction: 'LOCKED RULES',
      }
    );
    const parsed = JSON.parse(bodyText) as {
      systemInstruction?: { parts?: Array<{ text?: string }> };
      contents?: Array<{ role?: string; parts?: Array<{ text?: string; inlineData?: unknown }> }>;
    };
    assert.equal(parsed.systemInstruction?.parts?.[0]?.text, 'LOCKED RULES');
    assert.equal(parsed.contents?.[0]?.role, 'user');
    const userParts = parsed.contents?.[0]?.parts ?? [];
    assert.ok(userParts.some((p) => p.text === 'USER PAGE TEXT'));
    assert.ok(userParts.some((p) => p.inlineData));
    assert.equal(userParts.some((p) => p.text?.includes('LOCKED RULES')), false);
  } finally {
    globalThis.fetch = previousFetch;
    if (previousKey == null) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousKey;
  }
});

test('without systemInstruction the body omits the key', async () => {
  const previousKey = process.env.GEMINI_API_KEY;
  const previousFetch = globalThis.fetch;
  process.env.GEMINI_API_KEY = 'test-key';
  let bodyText = '';
  globalThis.fetch = async (_input, init) => {
    bodyText = String(init?.body);
    return new Response(
      JSON.stringify({
        candidates: [{ content: { parts: [{ text: '{"ok":true}' }] }, finishReason: 'STOP' }],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };
  try {
    await generateContentWithFallback('p', { data: 'abc', mimeType: 'image/jpeg' }, ['gemini-3.8-flash'], {
      skipModelDiscovery: true,
      maxModelsToTry: 1,
      preferRestApi: true,
    });
    const parsed = JSON.parse(bodyText) as Record<string, unknown>;
    assert.equal('systemInstruction' in parsed, false);
  } finally {
    globalThis.fetch = previousFetch;
    if (previousKey == null) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousKey;
  }
});

test('gemini.ts uses header auth and SDK systemInstruction', () => {
  const source = fs.readFileSync(path.join(process.cwd(), 'lib/domains/ai/gemini.ts'), 'utf8');
  assert.equal(source.includes('?key='), false);
  assert.equal(source.includes('&key='), false);
  assert.doesNotMatch(source, /key=\$\{/);
  assert.match(source, /getGenerativeModel\(\{[\s\S]*systemInstruction/);
});