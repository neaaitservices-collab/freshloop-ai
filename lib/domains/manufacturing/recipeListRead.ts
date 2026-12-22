import { prisma } from '@/lib/domains/inventory/ledger';
import { rememberLedgerRead, type LedgerReadOptions } from '@/lib/domains/inventory/ledgerCache';
import { RECIPE_API_LIST_SELECT, type RecipeApiListRow } from '@/lib/domains/manufacturing/recipeListSelect';

const RECIPE_LIST_MS = 45_000;
const recipeListCache = new Map<
  string,
  { at: number; gen: number; value: Promise<RecipeListBundle> }
>();

export type RecipeListBundle = {
  recipes: RecipeApiListRow[];
};

async function loadRecipeListBundle(): Promise<RecipeListBundle> {
  const recipes = await prisma.recipe.findMany({
    select: RECIPE_API_LIST_SELECT,
    orderBy: { createdAt: 'desc' },
  });
  return { recipes };
}

export function getRecipeListBundle(options?: LedgerReadOptions): Promise<RecipeListBundle> {
  return rememberLedgerRead(
    recipeListCache,
    'recipe-list-bundle',
    RECIPE_LIST_MS,
    loadRecipeListBundle,
    options
  );
}
