import assert from 'node:assert/strict';
import test from 'node:test';
import {
  canViewOrManageHiddenAdmin,
  getHiddenAdminEmails,
  isHiddenAdminEmail,
} from '@/lib/auth/hiddenAdmin';

const ENV_KEY = 'HIDDEN_ADMIN_EMAILS';

test('hidden admin emails parse from env', (t) => {
  const prior = process.env[ENV_KEY];
  t.after(() => {
    if (prior === undefined) delete process.env[ENV_KEY];
    else process.env[ENV_KEY] = prior;
  });

  delete process.env[ENV_KEY];
  assert.equal(getHiddenAdminEmails().size, 0);
  assert.equal(isHiddenAdminEmail('admin@freshloop.test'), false);

  process.env[ENV_KEY] = '';
  assert.equal(getHiddenAdminEmails().size, 0);

  process.env[ENV_KEY] = ', ,';
  assert.equal(getHiddenAdminEmails().size, 0);

  process.env[ENV_KEY] = ' Admin@FreshLoop.test , support@example.com ';
  const emails = getHiddenAdminEmails();
  assert.equal(emails.size, 2);
  assert.equal(emails.has('admin@freshloop.test'), true);
  assert.equal(emails.has('support@example.com'), true);
});

test('canViewOrManageHiddenAdmin', (t) => {
  const prior = process.env[ENV_KEY];
  t.after(() => {
    if (prior === undefined) delete process.env[ENV_KEY];
    else process.env[ENV_KEY] = prior;
  });
  process.env[ENV_KEY] = 'admin@freshloop.test';

  const hidden = { email: 'admin@freshloop.test' };
  const actorAdmin = { email: 'owner@freshloop.test' };
  const actorManager = { email: 'manager@freshloop.test' };
  const actorSelf = { email: 'Admin@FreshLoop.test' };
  const openTarget = { email: 'floor@freshloop.test' };

  assert.equal(canViewOrManageHiddenAdmin(actorAdmin, hidden), false);
  assert.equal(canViewOrManageHiddenAdmin(actorManager, hidden), false);
  assert.equal(canViewOrManageHiddenAdmin(actorSelf, hidden), true);
  assert.equal(canViewOrManageHiddenAdmin(actorAdmin, openTarget), true);
  assert.equal(canViewOrManageHiddenAdmin({}, hidden), false);
});