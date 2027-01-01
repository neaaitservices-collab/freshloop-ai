/**
 * FreshLoop order-minimum hint: whole cases converted to sellable units.
 */
import { formatUnits } from '@/lib/domains/receiving/yieldPricing';

export function orderMinimumUnitHint(input: {
  cases: number | string | null | undefined;
  unitsPerCase: number | null | undefined;
  containerSingular: string;
  containerPlural: string;
  unitLabel: string;
}): string | null {
  const unitsPerCase = input.unitsPerCase;
  if (unitsPerCase == null || !Number.isFinite(unitsPerCase) || unitsPerCase <= 0) {
    return null;
  }
  const rawCases = input.cases;
  if (rawCases == null || rawCases === '') return null;
  const cases = typeof rawCases === 'number' ? rawCases : Number(rawCases);
  if (!Number.isFinite(cases) || cases < 0) return null;
  const noun = cases === 1 ? input.containerSingular : input.containerPlural;
  const units = cases * unitsPerCase;
  return `${formatUnits(cases)} ${noun} = ${formatUnits(units)} ${input.unitLabel}`;
}
