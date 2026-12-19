import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { prismaErrorCode } from '@/lib/db/prismaErrorCode';

describe('prismaErrorCode', () => {
  it('reads P-codes from known-request-shaped objects', () => {
    const shaped = {
      code: 'P2002',
      meta: { target: ['slug'] },
      name: 'PrismaClientKnownRequestError',
      message: 'Unique constraint failed',
    };
    assert.equal(prismaErrorCode(shaped), 'P2002');
    assert.equal(prismaErrorCode({ code: 'P2002' }), 'P2002');
  });

  it('returns null for non-Prisma codes and non-objects', () => {
    assert.equal(prismaErrorCode({ code: 'ENOENT' }), null);
    assert.equal(prismaErrorCode(null), null);
    assert.equal(prismaErrorCode(undefined), null);
    assert.equal(prismaErrorCode('P2002'), null);
    assert.equal(prismaErrorCode(42), null);
  });
});