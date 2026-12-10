import type { RecipeFusionResult } from '@/lib/types';

/** Fixed sample used in Admin → Labels live preview (Toronto store). */
export const SAMPLE_DELI_LABEL_RECIPE: RecipeFusionResult = {
  id: 'sample-deli-label',
  recipeName: 'Rescued tomato panzanella',
  category: 'Salad / Panzanella',
  ingredientsUsed: [
    {
      name: 'Roma tomatoes',
      quantity: '2 kg',
      department: 'PRODUCE',
      estimatedCost: 4.2,
    },
    {
      name: 'Day-old focaccia',
      quantity: '4 loaves',
      department: 'BAKERY',
      estimatedCost: 3.1,
    },
    {
      name: 'Basil pesto',
      quantity: '250 g',
      department: 'DELI_KITCHEN',
      estimatedCost: 2.4,
    },
  ],
  portionSize: '~310 g',
  portionWeightGrams: 310,
  estimatedYield: '8 portions · ~310 g each',
  estimatedCost: 9.7,
  targetRetailPrice: 7.99,
  grossMarginPct: 42,
  instructions: ['Combine and chill before service.'],
  prepTimeMinutes: 25,
  allergens: ['Wheat', 'Milk'],
  createdAt: '2026-12-09T12:00:00.000Z',
};