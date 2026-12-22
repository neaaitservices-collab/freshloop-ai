import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { acquireCycleCountSettingsLock } from '@/lib/testing/cycleCountSettingsLock';
import { isFreshloopCiTestDatabase } from '@/lib/testing/databaseTestGuard';

const lockTargets = [
  'lib/domains/inventory/countSessions/cycleCountApprove.integration.test.ts',
  'lib/domains/inventory/countSessions/countRequests.integration.test.ts',
  'lib/domains/inventory/countSessions/countAllLocations.integration.test.ts',
  'lib/domains/inventory/countSessions/countApprovalFlow.integration.test.ts',
  'lib/domains/inventory/countSessions/countVarianceSummary.integration.test.ts',
  'lib/domains/inventory/countSessions/countSessionReopen.integration.test.ts',
  'lib/domains/labels/labelSettings.http.test.ts',
];

for (const relative of lockTargets) {
  test(`${relative} acquires the cycle count settings lock`, () => {
    const source = fs.readFileSync(path.join(process.cwd(), relative), 'utf8');
    assert.match(source, /acquireCycleCountSettingsLock/);
    assert.match(source, /await acquireCycleCountSettingsLock\(\)/);
    assert.match(source, /releaseCycleLock/);
  });
}

test('cycleCountApprove integration assertions stay intact', () => {
  const source = fs.readFileSync(
    path.join(process.cwd(), 'lib/domains/inventory/countSessions/cycleCountApprove.integration.test.ts'),
    'utf8',
  );
  assert.match(source, /assert\.equal\(dueBefore\.weeklyDue, true\)/);
  assert.match(source, /assert\.equal\(dueAfter\.weeklyDue, false\)/);
});

test('cycle count settings lock serializes two acquisitions on CI database', {
  skip: !isFreshloopCiTestDatabase(process.env.DATABASE_URL),
}, async () => {
  const first = await acquireCycleCountSettingsLock();
  let secondHeld = false;
  const secondReady = new Promise<void>((resolve) => {
    void acquireCycleCountSettingsLock().then(async (release) => {
      secondHeld = true;
      await release();
      resolve();
    });
  });

  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(secondHeld, false);
  await first();
  await secondReady;
  assert.equal(secondHeld, true);
});