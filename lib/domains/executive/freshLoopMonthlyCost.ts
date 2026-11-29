import { fromCents } from '@/lib/utils/money';

/** $180/mo — used when store_settings.freshloop_monthly_cost_cents is null. */
export const DEFAULT_FRESHLOOP_MONTHLY_COST_USD = 180;
export const DEFAULT_FRESHLOOP_MONTHLY_COST_CENTS = 18_000;

export function freshLoopMonthlyCostUsd(cents: number | null | undefined): number {
  if (cents == null || !Number.isFinite(cents) || cents < 0) {
    return DEFAULT_FRESHLOOP_MONTHLY_COST_USD;
  }
  return fromCents(cents);
}

export function isDefaultFreshLoopMonthlyCost(cents: number | null | undefined): boolean {
  return cents == null || cents === DEFAULT_FRESHLOOP_MONTHLY_COST_CENTS;
}