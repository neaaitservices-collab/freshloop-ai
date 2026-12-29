import assert from 'node:assert/strict';
import test from 'node:test';
import {
  RecipeEditorCatalogError,
  actorMayOverrideRecipePrice,
  assertRecipePriceOverrideAllowed,
} from '@/lib/domains/recipes/recipeEditorCatalogGuard';
import type { AuthSessionUser } from '@/lib/auth/staffSnapshot';
import type { RoleName } from '@/lib/utils/roles';

function user(role: RoleName): AuthSessionUser {
  return {
    id: `guard-${role}`,
    name: 'Guard',
    email: `${role.toLowerCase()}@freshloop.test`,
    role,
    position: 'Staff',
    hourlyRate: null,
  };
}

test('only ADMIN may override recipe price or margin', () => {
  assert.equal(actorMayOverrideRecipePrice(user('ADMIN')), true);
  for (const role of ['STORE_MANAGER', 'DELI_CHEF'] as const) {
    assert.equal(actorMayOverrideRecipePrice(user(role)), false, role);
    assert.doesNotThrow(() => assertRecipePriceOverrideAllowed(user(role), {}));
    assert.throws(
      () => assertRecipePriceOverrideAllowed(user(role), { targetRetailPrice: 9.5 }),
      (error: unknown) =>
        error instanceof RecipeEditorCatalogError &&
        error.statusCode === 403 &&
        error.message.includes('admin')
    );
    assert.throws(
      () => assertRecipePriceOverrideAllowed(user(role), { targetMarginPct: 40 }),
      (error: unknown) => error instanceof RecipeEditorCatalogError && error.statusCode === 403
    );
  }
  assert.doesNotThrow(() =>
    assertRecipePriceOverrideAllowed(user('ADMIN'), {
      targetRetailPrice: 9.5,
      targetMarginPct: 40,
    })
  );
});
