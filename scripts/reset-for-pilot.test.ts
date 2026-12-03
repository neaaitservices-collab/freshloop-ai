import assert from 'node:assert/strict';
import test from 'node:test';
import {
  PilotResetGuardError,
  parseDatabaseUrl,
  validatePilotResetEnv,
} from './pilotResetGuard';

const sampleUrl =
  'postgresql://user:secret@db.example.com:5432/freshloop_pilot?pgbouncer=true';

test('validatePilotResetEnv refuses without ALLOW_PILOT_RESET=CONFIRM', () => {
  assert.throws(
    () =>
      validatePilotResetEnv({
        DATABASE_URL: sampleUrl,
        PILOT_RESET_TARGET_DB: 'db.example.com',
      }),
    (err: unknown) => {
      assert.ok(err instanceof PilotResetGuardError);
      assert.match(err.message, /ALLOW_PILOT_RESET=CONFIRM/);
      return true;
    },
  );
});

test('validatePilotResetEnv refuses when PILOT_RESET_TARGET_DB does not match DATABASE_URL', () => {
  assert.throws(
    () =>
      validatePilotResetEnv({
        ALLOW_PILOT_RESET: 'CONFIRM',
        DATABASE_URL: sampleUrl,
        PILOT_RESET_TARGET_DB: 'wrong-host',
      }),
    (err: unknown) => {
      assert.ok(err instanceof PilotResetGuardError);
      assert.match(err.message, /does not match DATABASE_URL/);
      return true;
    },
  );
});

test('validatePilotResetEnv refuses production without backup acknowledgement', () => {
  assert.throws(
    () =>
      validatePilotResetEnv({
        ALLOW_PILOT_RESET: 'CONFIRM',
        DATABASE_URL: sampleUrl,
        PILOT_RESET_TARGET_DB: 'freshloop_pilot',
        NODE_ENV: 'production',
      }),
    (err: unknown) => {
      assert.ok(err instanceof PilotResetGuardError);
      assert.match(err.message, /ALLOW_PRODUCTION_PILOT_RESET/);
      return true;
    },
  );
});

test('validatePilotResetEnv passes with host match', () => {
  assert.doesNotThrow(() =>
    validatePilotResetEnv({
      ALLOW_PILOT_RESET: 'CONFIRM',
      DATABASE_URL: sampleUrl,
      PILOT_RESET_TARGET_DB: 'db.example.com',
      NODE_ENV: 'development',
    }),
  );
});

test('validatePilotResetEnv passes with database name match in production when backed up', () => {
  assert.doesNotThrow(() =>
    validatePilotResetEnv({
      ALLOW_PILOT_RESET: 'CONFIRM',
      DATABASE_URL: sampleUrl,
      PILOT_RESET_TARGET_DB: 'freshloop_pilot',
      NODE_ENV: 'production',
      ALLOW_PRODUCTION_PILOT_RESET: 'YES_I_BACKED_UP_DB',
    }),
  );
});

test('parseDatabaseUrl extracts host and database from postgres URL', () => {
  assert.deepEqual(parseDatabaseUrl(sampleUrl), {
    host: 'db.example.com',
    database: 'freshloop_pilot',
  });
});