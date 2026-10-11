/**
 * Loyalty programme rules
 * =======================
 *
 * Points are earned on what the customer actually paid (after discounts),
 * never on MRP, and never on the portion paid with points — earning points on
 * points is a loop that inflates the liability on the balance sheet.
 *
 * Every point balance change is written to `loyalty_ledger` inside the
 * checkout transaction; `customers.loyaltyPoints` is a cache of its sum.
 */

import { type Paise, ZERO, paise, subtract, minOf } from "../money/index";
import type { LoyaltyTier } from "../types/index";

export interface LoyaltyRules {
  /** Points earned per 100 rupees (10,000 paise) of eligible spend. */
  pointsPer100Rupees: number;
  /** Multiplier by tier. */
  tierMultiplier: Record<LoyaltyTier, number>;
  /** Value of one point when redeemed, in paise. */
  redemptionValuePaise: number;
  /** Cannot redeem below this balance — keeps tiny redemptions off the till. */
  minimumRedeemablePoints: number;
  /** Max share of a bill payable by points. */
  maxRedemptionShare: number;
  /** Lifetime-spend thresholds (paise) to reach each tier. */
  tierThresholds: Record<LoyaltyTier, Paise>;
  pointsExpiryDays: number;
}

export const DEFAULT_LOYALTY_RULES: LoyaltyRules = {
  pointsPer100Rupees: 1,
  tierMultiplier: { bronze: 1, silver: 1.25, gold: 1.5, platinum: 2 },
  redemptionValuePaise: 25, // 1 point = 25 paise -> 1% back at bronze
  minimumRedeemablePoints: 100,
  maxRedemptionShare: 0.5,
  tierThresholds: {
    bronze: paise(0),
    silver: paise(10_000_00), // Rs 10,000
    gold: paise(50_000_00), // Rs 50,000
    platinum: paise(1_50_000_00), // Rs 1.5 lakh
  },
  pointsExpiryDays: 365,
};

/** Points earned on a bill. Whole points only, rounded down. */
export function pointsEarned(
  eligibleSpend: Paise,
  tier: LoyaltyTier,
  rules: LoyaltyRules = DEFAULT_LOYALTY_RULES,
): number {
  if (eligibleSpend <= 0) return 0;
  const base = (eligibleSpend / 10_000) * rules.pointsPer100Rupees;
  return Math.floor(base * rules.tierMultiplier[tier]);
}

/** The tier a lifetime spend qualifies for. */
export function tierForLifetimeSpend(
  lifetimeSpend: Paise,
  rules: LoyaltyRules = DEFAULT_LOYALTY_RULES,
): LoyaltyTier {
  const order: LoyaltyTier[] = ["platinum", "gold", "silver", "bronze"];
  for (const tier of order) {
    if (lifetimeSpend >= rules.tierThresholds[tier]) return tier;
  }
  return "bronze";
}

/** Progress to the next tier, for the shopper app's progress ring. */
export function tierProgress(
  lifetimeSpend: Paise,
  rules: LoyaltyRules = DEFAULT_LOYALTY_RULES,
): { current: LoyaltyTier; next: LoyaltyTier | null; remaining: Paise; progress: number } {
  const current = tierForLifetimeSpend(lifetimeSpend, rules);
  const order: LoyaltyTier[] = ["bronze", "silver", "gold", "platinum"];
  const idx = order.indexOf(current);
  const next = idx < order.length - 1 ? order[idx + 1]! : null;
  if (!next) return { current, next: null, remaining: ZERO, progress: 1 };
  const from = rules.tierThresholds[current];
  const to = rules.tierThresholds[next];
  const span = to - from;
  return {
    current,
    next,
    remaining: subtract(to, lifetimeSpend),
    progress: span > 0 ? Math.min(1, Math.max(0, (lifetimeSpend - from) / span)) : 1,
  };
}

/**
 * How many points can be applied to this bill, and what they are worth.
 * Clamped by balance, by the max-share rule, and by the bill itself.
 */
export function maxRedeemable(
  balance: number,
  billTotal: Paise,
  rules: LoyaltyRules = DEFAULT_LOYALTY_RULES,
): { points: number; value: Paise } {
  if (balance < rules.minimumRedeemablePoints || billTotal <= 0) return { points: 0, value: ZERO };
  const capValue = paise(Math.floor(billTotal * rules.maxRedemptionShare));
  const balanceValue = paise(balance * rules.redemptionValuePaise);
  const value = minOf(capValue, balanceValue);
  const points = Math.floor(value / rules.redemptionValuePaise);
  return { points, value: paise(points * rules.redemptionValuePaise) };
}
