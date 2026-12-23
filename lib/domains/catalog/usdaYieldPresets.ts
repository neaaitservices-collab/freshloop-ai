export interface UsdaYieldPreset {
  id: string;
  label: string;
  category: 'Produce' | 'Meat & Poultry' | 'Kitchen';
  yieldPct: number;
  note: string;
}

export const USDA_YIELD_PRESETS: readonly UsdaYieldPreset[] = [
  {
    id: 'tomatoes-cored-diced',
    label: 'Tomatoes (cored/diced)',
    category: 'Produce',
    yieldPct: 91,
    note: 'USDA Handbook 102: cored and diced tomatoes.',
  },
  {
    id: 'mushrooms-trimmed',
    label: 'Mushrooms (trimmed)',
    category: 'Produce',
    yieldPct: 92,
    note: 'USDA Handbook 102: trimmed mushrooms.',
  },
  {
    id: 'strawberries-hulled',
    label: 'Strawberries (hulled)',
    category: 'Produce',
    yieldPct: 91,
    note: 'USDA Handbook 102: hulled strawberries.',
  },
  {
    id: 'yellow-onions-peeled',
    label: 'Yellow Onions (peeled)',
    category: 'Produce',
    yieldPct: 87,
    note: 'USDA Handbook 102: peeled yellow onions.',
  },
  {
    id: 'garlic-peeled',
    label: 'Garlic (peeled)',
    category: 'Produce',
    yieldPct: 87,
    note: 'USDA Handbook 102: peeled garlic.',
  },
  {
    id: 'celery-trimmed',
    label: 'Celery (trimmed)',
    category: 'Produce',
    yieldPct: 82,
    note: 'USDA Handbook 102: trimmed celery.',
  },
  {
    id: 'bell-peppers-seeded',
    label: 'Bell Peppers (seeded)',
    category: 'Produce',
    yieldPct: 81,
    note: 'USDA Handbook 102: seeded bell peppers.',
  },
  {
    id: 'potatoes-peeled',
    label: 'Potatoes (peeled)',
    category: 'Produce',
    yieldPct: 80,
    note: 'USDA Handbook 102: peeled potatoes.',
  },
  {
    id: 'carrots-peeled',
    label: 'Carrots (peeled)',
    category: 'Produce',
    yieldPct: 80,
    note: 'USDA Handbook 102: peeled carrots.',
  },
  {
    id: 'cabbage-cored',
    label: 'Cabbage (cored)',
    category: 'Produce',
    yieldPct: 79,
    note: 'USDA Handbook 102: cored cabbage.',
  },
  {
    id: 'romaine-lettuce-trimmed',
    label: 'Romaine / Lettuce (trimmed)',
    category: 'Produce',
    yieldPct: 78,
    note: 'USDA Handbook 102: trimmed romaine and lettuce.',
  },
  {
    id: 'avocado-pitted-peeled',
    label: 'Avocado (pitted & peeled)',
    category: 'Produce',
    yieldPct: 74,
    note: 'USDA Handbook 102: pitted and peeled avocado.',
  },
  {
    id: 'broccoli-florets',
    label: 'Broccoli (florets)',
    category: 'Produce',
    yieldPct: 61,
    note: 'USDA Handbook 102: broccoli florets.',
  },
  {
    id: 'cauliflower-florets',
    label: 'Cauliflower (florets)',
    category: 'Produce',
    yieldPct: 58,
    note: 'USDA Handbook 102: cauliflower florets.',
  },
  {
    id: 'pineapple-peeled-cored',
    label: 'Pineapple (peeled & cored)',
    category: 'Produce',
    yieldPct: 52,
    note: 'USDA Handbook 102: peeled and cored pineapple.',
  },
  {
    id: 'watermelon-rind-removed',
    label: 'Watermelon (rind removed)',
    category: 'Produce',
    yieldPct: 52,
    note: 'USDA Handbook 102: watermelon with rind removed.',
  },
  {
    id: 'chicken-breast-trimmed',
    label: 'Chicken Breast (trimmed)',
    category: 'Meat & Poultry',
    yieldPct: 88,
    note: 'USDA Handbook 102: trimmed chicken breast.',
  },
  {
    id: 'beef-chuck-trim',
    label: 'Beef Chuck / Trim',
    category: 'Meat & Poultry',
    yieldPct: 82,
    note: 'USDA Handbook 102: beef chuck trim yield.',
  },
  {
    id: 'pork-loin-trimmed',
    label: 'Pork Loin (trimmed)',
    category: 'Meat & Poultry',
    yieldPct: 85,
    note: 'USDA Handbook 102: trimmed pork loin.',
  },
  {
    id: 'salmon-fillet-skinned-trimmed',
    label: 'Salmon Fillet (skinned & trimmed)',
    category: 'Meat & Poultry',
    yieldPct: 86,
    note: 'USDA Handbook 102: skinned and trimmed salmon fillet.',
  },
  {
    id: 'no-trim-as-purchased',
    label: 'No Trim / As-Purchased (100%)',
    category: 'Kitchen',
    yieldPct: 100,
    note: 'No prep trim. Recipe quantity equals as-purchased weight.',
  },
];

export function findUsdaYieldPreset(id: string): UsdaYieldPreset | undefined {
  return USDA_YIELD_PRESETS.find((preset) => preset.id === id);
}
