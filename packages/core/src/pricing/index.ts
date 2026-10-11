/**
 * Promotion engine
 * ================
 *
 * Turns a set of active promotions and a basket into per-line and bill-level
 * discounts, which then feed `computeBill()`. Pure and deterministic: the same
 * basket and promotions always produce the same discounts, so the shopper's
 * phone, the till and an after-the-fact audit all agree.
 *
 * Resolution rules (what a merchandiser expects):
 *
 *  1. Promotions are evaluated in ascending `priority`, then by code.
 *  2. A NON-stackable promotion "claims" the lines it discounts; later
 *     promotions skip claimed lines. This prevents 20% off + buy-1-get-1 on
 *     the same carton.
 *  3. Stackable promotions apply on top of whatever is left.
 *  4. Bill-level thresholds ("Rs 100 off above Rs 1000") are evaluated last,
 *     against the basket *after* item promotions — otherwise a shopper
 *     qualifies for a threshold using money they never spend.
 *  5. Buy-X-get-Y gives away the CHEAPEST qualifying units. Giving away the
 *     most expensive would be a gift the merchandiser did not intend.
 */

import {
  type Paise,
  ZERO,
  add,
  allocateByWeight,
  minOf,
  multiply,
  paise,
  percentOf,
  subtract,
} from "../money/index";
import type { LoyaltyTier, Promotion } from "../types/index";

export interface PromoLine {
  /** Stable key for this basket line. */
  key: string;
  productId: string;
  categoryId: string;
  /** Ancestor path, so a promo on "Dairy" reaches "Dairy > Milk". */
  categoryPath?: string;
  brandId?: string | null;
  quantity: number;
  unitPrice: Paise;
}

export interface AppliedPromotion {
  promotionId: string;
  code: string;
  name: string;
  kind: Promotion["kind"];
  discount: Paise;
  lineKeys: string[];
  /** Shown to the shopper: "Buy 2 Get 1 on Parle-G: you saved Rs 10". */
  description: string;
}

export interface PromotionOutcome {
  lineDiscounts: Map<string, { discount: Paise; promotionIds: string[]; reasons: string[] }>;
  billDiscount: Paise;
  billDiscountPromotionIds: string[];
  applied: AppliedPromotion[];
  /** Near-miss nudges: "Add Rs 120 more to unlock Rs 100 off". */
  nudges: Array<{ promotionId: string; message: string; shortfall: Paise }>;
}

const TIER_ORDER: LoyaltyTier[] = ["bronze", "silver", "gold", "platinum"];
const tierAtLeast = (have: LoyaltyTier | null | undefined, need: LoyaltyTier) =>
  have ? TIER_ORDER.indexOf(have) >= TIER_ORDER.indexOf(need) : false;

function lineMatchesScope(line: PromoLine, scope: Promotion["scope"], categoryPathsById?: Map<string, string>): boolean {
  const { productIds, categoryIds, brandIds } = scope;
  const hasAnyScope = Boolean(productIds?.length || categoryIds?.length || brandIds?.length);
  if (!hasAnyScope) return true;

  if (productIds?.length && productIds.includes(line.productId)) return true;
  if (brandIds?.length && line.brandId && brandIds.includes(line.brandId)) return true;
  if (categoryIds?.length) {
    if (categoryIds.includes(line.categoryId)) return true;
    // Hierarchical match through the materialised path.
    if (line.categoryPath && categoryPathsById) {
      for (const cid of categoryIds) {
        const p = categoryPathsById.get(cid);
        if (p && (line.categoryPath === p || line.categoryPath.startsWith(`${p}/`))) return true;
      }
    }
  }
  return false;
}

export function isPromotionLive(
  promo: Promotion,
  ctx: { now: Date; storeId: string; customerTier?: LoyaltyTier | null },
): boolean {
  if (!promo.isActive || promo.archivedAt) return false;
  if (promo.validFrom > ctx.now || promo.validTo < ctx.now) return false;
  if (promo.storeIds && promo.storeIds.length > 0 && !promo.storeIds.includes(ctx.storeId)) return false;
  if (promo.usageLimitTotal != null && promo.usageCount >= promo.usageLimitTotal) return false;
  if (promo.requiresLoyaltyTier && !tierAtLeast(ctx.customerTier, promo.requiresLoyaltyTier)) return false;
  return true;
}

const rs = (p: Paise) => `₹${(p / 100).toFixed(p % 100 === 0 ? 0 : 2)}`;

export function evaluatePromotions(
  lines: PromoLine[],
  promotions: Promotion[],
  ctx: {
    now: Date;
    storeId: string;
    customerTier?: LoyaltyTier | null;
    categoryPathsById?: Map<string, string>;
  },
): PromotionOutcome {
  const lineDiscounts: PromotionOutcome["lineDiscounts"] = new Map();
  const applied: AppliedPromotion[] = [];
  const nudges: PromotionOutcome["nudges"] = [];
  const claimed = new Set<string>();

  const gross = new Map(lines.map((l) => [l.key, multiply(l.unitPrice, l.quantity)]));
  /** Remaining discountable value per line after earlier promotions. */
  const remaining = new Map(gross);

  const live = promotions
    .filter((p) => isPromotionLive(p, ctx))
    .sort((a, b) => a.priority - b.priority || a.code.localeCompare(b.code));

  const itemPromos = live.filter((p) => p.kind !== "threshold_discount");
  const thresholdPromos = live.filter((p) => p.kind === "threshold_discount");

  const credit = (key: string, amount: Paise, promo: Promotion, reason: string) => {
    if (amount <= 0) return;
    const cap = remaining.get(key) ?? ZERO;
    const actual = minOf(amount, cap);
    if (actual <= 0) return;
    remaining.set(key, subtract(cap, actual));
    const cur = lineDiscounts.get(key) ?? { discount: ZERO, promotionIds: [], reasons: [] };
    cur.discount = add(cur.discount, actual);
    if (!cur.promotionIds.includes(promo._id)) cur.promotionIds.push(promo._id);
    cur.reasons.push(reason);
    lineDiscounts.set(key, cur);
    return actual;
  };

  for (const promo of itemPromos) {
    const eligible = lines.filter(
      (l) =>
        lineMatchesScope(l, promo.scope, ctx.categoryPathsById) &&
        (promo.stackable || !claimed.has(l.key)) &&
        (remaining.get(l.key) ?? ZERO) > 0,
    );
    if (eligible.length === 0) continue;

    const eligibleQty = eligible.reduce((s, l) => s + l.quantity, 0);
    if (promo.scope.minQuantity && eligibleQty < promo.scope.minQuantity) {
      nudges.push({
        promotionId: promo._id,
        message: `Add ${promo.scope.minQuantity - eligibleQty} more to unlock "${promo.name}"`,
        shortfall: ZERO,
      });
      continue;
    }

    let total = ZERO;
    const touched: string[] = [];

    switch (promo.kind) {
      case "percentage_off": {
        const pct = promo.benefit.percentOff ?? 0;
        let wanted = eligible.map((l) => percentOf(remaining.get(l.key) ?? ZERO, pct));
        const sumWanted = add(...wanted, ZERO);
        // Respect the cap by scaling the allocation, so it stays proportional.
        if (promo.benefit.maxDiscount && sumWanted > promo.benefit.maxDiscount) {
          wanted = allocateByWeight(promo.benefit.maxDiscount, wanted);
        }
        eligible.forEach((l, i) => {
          const got = credit(l.key, wanted[i] ?? ZERO, promo, `${pct}% off`);
          if (got) {
            total = add(total, got);
            touched.push(l.key);
          }
        });
        break;
      }

      case "flat_off": {
        const flat = promo.benefit.flatOff ?? ZERO;
        const pool = add(...eligible.map((l) => remaining.get(l.key) ?? ZERO), ZERO);
        const shares = allocateByWeight(minOf(flat, pool), eligible.map((l) => remaining.get(l.key) ?? ZERO));
        eligible.forEach((l, i) => {
          const got = credit(l.key, shares[i] ?? ZERO, promo, `${rs(flat)} off`);
          if (got) {
            total = add(total, got);
            touched.push(l.key);
          }
        });
        break;
      }

      case "buy_x_get_y": {
        const buy = promo.benefit.buyQuantity ?? 0;
        const get = promo.benefit.getQuantity ?? 0;
        if (buy <= 0 || get <= 0) break;
        // Expand to individual units, cheapest first, and give away `get` of
        // every `buy+get` group starting from the cheapest.
        const units: Array<{ key: string; price: Paise }> = [];
        for (const l of eligible) {
          const whole = Math.floor(l.quantity);
          for (let i = 0; i < whole; i += 1) units.push({ key: l.key, price: l.unitPrice });
        }
        const groups = Math.floor(units.length / (buy + get));
        if (groups === 0) {
          nudges.push({
            promotionId: promo._id,
            message: `Add ${buy + get - units.length} more for "${promo.name}"`,
            shortfall: ZERO,
          });
          break;
        }
        units.sort((a, b) => a.price - b.price);
        const freeUnits = units.slice(0, groups * get);
        const perLine = new Map<string, Paise>();
        for (const u of freeUnits) perLine.set(u.key, add(perLine.get(u.key) ?? ZERO, u.price));
        for (const [key, amount] of perLine) {
          const got = credit(key, amount, promo, `Buy ${buy} get ${get}`);
          if (got) {
            total = add(total, got);
            touched.push(key);
          }
        }
        break;
      }

      case "bundle_price": {
        const size = promo.scope.minQuantity ?? promo.benefit.buyQuantity ?? 0;
        const bundlePrice = promo.benefit.bundlePrice;
        if (!size || !bundlePrice) break;
        const units: Array<{ key: string; price: Paise }> = [];
        for (const l of eligible) {
          for (let i = 0; i < Math.floor(l.quantity); i += 1) units.push({ key: l.key, price: l.unitPrice });
        }
        // Bundle the most expensive units first — that is where the shopper saves.
        units.sort((a, b) => b.price - a.price);
        const bundles = Math.floor(units.length / size);
        for (let b = 0; b < bundles; b += 1) {
          const group = units.slice(b * size, (b + 1) * size);
          const groupValue = add(...group.map((u) => u.price), ZERO);
          const saving = subtract(groupValue, bundlePrice);
          if (saving <= 0) continue;
          const shares = allocateByWeight(saving, group.map((u) => u.price));
          group.forEach((u, i) => {
            const got = credit(u.key, shares[i] ?? ZERO, promo, `${size} for ${rs(bundlePrice)}`);
            if (got) {
              total = add(total, got);
              if (!touched.includes(u.key)) touched.push(u.key);
            }
          });
        }
        break;
      }

      default:
        break;
    }

    if (total > 0) {
      if (!promo.stackable) touched.forEach((k) => claimed.add(k));
      applied.push({
        promotionId: promo._id,
        code: promo.code,
        name: promo.name,
        kind: promo.kind,
        discount: total,
        lineKeys: touched,
        description: `${promo.name}: you saved ${rs(total)}`,
      });
    }
  }

  // -- Bill-level thresholds, evaluated against the post-promo basket ------
  let billDiscount = ZERO;
  const billDiscountPromotionIds: string[] = [];
  const basketAfterItems = add(...[...remaining.values()], ZERO);

  for (const promo of thresholdPromos) {
    const min = promo.scope.minBillValue ?? ZERO;
    const available = subtract(basketAfterItems, billDiscount);
    if (available < min) {
      const shortfall = subtract(min, available);
      // Only nudge when it is within reach; "add Rs 4000 more" is noise.
      if (shortfall <= paise(Math.max(min * 0.3, 10000))) {
        nudges.push({
          promotionId: promo._id,
          message: `Add ${rs(shortfall)} more to unlock "${promo.name}"`,
          shortfall,
        });
      }
      continue;
    }
    let amount = promo.benefit.flatOff ?? ZERO;
    if (promo.benefit.percentOff) amount = add(amount, percentOf(available, promo.benefit.percentOff));
    if (promo.benefit.maxDiscount) amount = minOf(amount, promo.benefit.maxDiscount);
    amount = minOf(amount, available);
    if (amount <= 0) continue;
    billDiscount = add(billDiscount, amount);
    billDiscountPromotionIds.push(promo._id);
    applied.push({
      promotionId: promo._id,
      code: promo.code,
      name: promo.name,
      kind: promo.kind,
      discount: amount,
      lineKeys: [],
      description: `${promo.name}: ${rs(amount)} off your bill`,
    });
    if (!promo.stackable) break;
  }

  return { lineDiscounts, billDiscount, billDiscountPromotionIds, applied, nudges };
}
