import { Department } from '@prisma/client';

const DEPARTMENT_ORDER: readonly Department[] = [
  Department.PRODUCE,
  Department.DAIRY,
  Department.BAKERY,
  Department.PANTRY,
  Department.DELI_KITCHEN,
  Department.GROCERY,
  Department.BEER_ALCOHOL,
];

type AliasRule = { department: Department; aliases: readonly string[] };

const ALIAS_RULES: readonly AliasRule[] = [
  {
    department: Department.PRODUCE,
    aliases: ['produce', 'fruit', 'fruits', 'vegetable', 'vegetables', 'veggies'],
  },
  { department: Department.DAIRY, aliases: ['dairy', 'cheese', 'milk', 'eggs'] },
  { department: Department.BAKERY, aliases: ['bakery', 'bread', 'baked goods', 'pastries'] },
  { department: Department.PANTRY, aliases: ['pantry', 'canned', 'dry goods', 'snacks'] },
  {
    department: Department.DELI_KITCHEN,
    aliases: [
      'deli',
      'deli kitchen',
      'prepared',
      'prepared foods',
      'kitchen',
      'hot bar',
      'ready to eat',
    ],
  },
  {
    department: Department.GROCERY,
    aliases: ['grocery', 'groceries', 'frozen', 'beverages', 'household'],
  },
  { department: Department.BEER_ALCOHOL, aliases: ['beer', 'wine', 'alcohol', 'liquor', 'spirits', 'cider'] },
];

/** Normalize Square category labels for alias lookup. */
export function normalizeSquareCategoryName(value: string): string {
  let normalized = value.trim().toLowerCase();
  normalized = normalized.normalize('NFD').replace(/\p{M}/gu, '');
  normalized = normalized.replace(/[^\p{L}\p{N}\s]+/gu, ' ');
  return normalized.replace(/\s+/g, ' ').trim();
}

function exactDepartmentMatch(normalized: string): Department | null {
  for (const rule of ALIAS_RULES) {
    for (const alias of rule.aliases) {
      if (normalized === alias) return rule.department;
    }
  }
  return null;
}

function wholeWordDepartmentMatch(normalized: string): Department | null {
  const padded = ` ${normalized} `;
  for (const department of DEPARTMENT_ORDER) {
    const rule = ALIAS_RULES.find((row) => row.department === department);
    if (!rule) continue;
    for (const alias of rule.aliases) {
      if (alias.includes(' ')) {
        if (padded.includes(` ${alias} `)) return department;
      } else if (new RegExp(`\\b${escapeRegExp(alias)}\\b`).test(normalized)) {
        return department;
      }
    }
  }
  return null;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Map a Square category name to a FreshLoop department, or null when unknown. */
export function mapSquareCategoryToDepartment(
  categoryName: string | null | undefined
): Department | null {
  if (categoryName == null) return null;
  const normalized = normalizeSquareCategoryName(categoryName);
  if (!normalized) return null;
  if (normalized === 'uncategorized') return null;
  return exactDepartmentMatch(normalized) ?? wholeWordDepartmentMatch(normalized);
}