import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Prisma } from '@prisma/client';
import { apiErrorFromUnknown, prismaSetupHint } from '@/lib/domains/ai/apiError';

describe('apiError hardening', () => {
  it('does not leak CLI migration commands on Prisma P2021 errors', async () => {
    const err = new Prisma.PrismaClientKnownRequestError('Table floor_bundle_promos does not exist', {
      code: 'P2021',
      clientVersion: '6.19.3',
    });
    const hint = prismaSetupHint(err);
    assert.ok(hint);
    assert.equal(hint.includes('npx prisma'), false);
    assert.equal(hint.includes('migrate deploy'), false);
    assert.equal(hint.includes('floor_bundle_promos'), false);

    const res = apiErrorFromUnknown(err, 'Fallback error.');
    assert.equal(res.status, 503);
    const body = (await res.json()) as { error?: string };
    assert.equal((body.error ?? '').includes('npx prisma'), false);
    assert.equal((body.error ?? '').includes('migrate deploy'), false);
  });

  it('does not leak raw internal error messages on generic 500 responses', async () => {
    const rawErrors = [
      new Error('Prisma client is out of date. Run: npm run db:generate'),
      new Error('Invalid `prisma.user.findUnique()` invocation: column missing'),
      new Error('Something required failed internally: secret connection string'),
    ];
    for (const err of rawErrors) {
      const res = apiErrorFromUnknown(err, 'Operation failed.');
      assert.equal(res.status, 500);
      const body = (await res.json()) as { error?: string };
      assert.equal(body.error, 'Operation failed.');
    }
  });

  it('still returns client-safe 400 domain errors without leaking SQL/Prisma internals', async () => {
    const safeRes = apiErrorFromUnknown(new Error('Item was not found.'), 'Fallback.');
    assert.equal(safeRes.status, 400);
    const safeBody = (await safeRes.json()) as { error?: string };
    assert.equal(safeBody.error, 'Item was not found.');

    const leakyRes = apiErrorFromUnknown(
      new Error('Prisma relation foo not found\nstack detail'),
      'Fallback.'
    );
    assert.equal(leakyRes.status, 400);
    const leakyBody = (await leakyRes.json()) as { error?: string };
    assert.equal(leakyBody.error, 'Fallback.');
  });
});
