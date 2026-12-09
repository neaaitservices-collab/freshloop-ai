import assert from 'node:assert/strict';
import test from 'node:test';
import { Prisma } from '@prisma/client';
import { isUnknownIngredientForeignKey } from '@/lib/domains/manufacturing/recipeIngredientError';

function known(code: string, meta: Record<string, unknown>): Prisma.PrismaClientKnownRequestError {
  return new Prisma.PrismaClientKnownRequestError('Foreign key constraint failed', {
    code,
    clientVersion: 'test',
    meta,
  });
}

test('an unknown ingredient foreign key is a client error', () => {
  assert.equal(
    isUnknownIngredientForeignKey(
      known('P2003', { constraint: 'recipe_boms_ingredientProductId_fkey' }),
    ),
    true,
  );
  assert.equal(
    isUnknownIngredientForeignKey(
      known('P2003', { field_name: 'ingredientProductId', modelName: 'RecipeBOM' }),
    ),
    true,
  );
  assert.equal(
    isUnknownIngredientForeignKey(
      known('P2003', {
        modelName: 'Recipe',
        constraint: 'recipe_boms_ingredientProductId_fkey',
      }),
    ),
    true,
  );
});

test('other foreign keys and other Prisma codes stay unmatched', () => {
  assert.equal(
    isUnknownIngredientForeignKey(
      known('P2003', { field_name: 'outputProductId', modelName: 'Recipe', constraint: 'recipes_outputProductId_fkey' }),
    ),
    false,
  );
  assert.equal(
    isUnknownIngredientForeignKey(known('P2003', { modelName: 'RecipeBOM', constraint: 'RecipeBOM_fkey' })),
    false,
  );
  assert.equal(
    isUnknownIngredientForeignKey(
      known('P2003', { modelName: 'RecipeBOM', constraint: 'recipe_boms_recipeId_fkey' }),
    ),
    false,
  );
  assert.equal(
    isUnknownIngredientForeignKey(
      known('P2003', { modelName: 'Recipe', field_name: 'recipeId', constraint: 'recipe_boms_recipeId_fkey' }),
    ),
    false,
  );
  assert.equal(isUnknownIngredientForeignKey(known('P2002', { modelName: 'RecipeBOM' })), false);
  assert.equal(isUnknownIngredientForeignKey(new Error('ingredientProductId')), false);
  assert.equal(isUnknownIngredientForeignKey(known('P2003', {})), false);
});
