/**
 * Money
 * =====
 *
 * Every monetary amount in this system is an INTEGER NUMBER OF PAISE
 * (1 rupee = 100 paise), never a float.
 *
 * Why this matters: `0.1 + 0.2 === 0.30000000000000004` in IEEE-754. In a POS
 * that error compounds across line items, tax splits and payment tenders until
 * a bill no longer balances and the cash drawer does not reconcile at end of
 * day. Mongo makes this worse than SQL, because a JS float lands in BSON as a
 * `double` with the error baked in permanently.
 *
 * So: store paise as a BSON 64-bit integer (`Long` / `NumberLong`), do all
 * arithmetic on integers, and format to rupees only at the display boundary.
 *
 * A branded type is used so a bare `number` cannot be passed where paise is
 * expected — the compiler catches unit confusion, which is the classic source
 * of 100x billing bugs.
 */

declare const PaiseBrand: unique symbol;

/** An integer count of paise. Construct with {@link paise} or {@link fromRupees}. */
export type Paise = number & { readonly [PaiseBrand]: true };

export const ZERO: Paise = 0 as Paise;

/** Largest amount we accept: 10,00,00,000 rupees. Guards overflow and typos. */
const MAX_PAISE = 100_000_000_00;

export class MoneyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MoneyError";
  }
}

/** Assert an already-integral paise value. Use at trust boundaries (DB, API). */
export function paise(value: number): Paise {
  if (!Number.isFinite(value)) {
    throw new MoneyError(`Amount must be finite, received ${value}`);
  }
  if (!Number.isInteger(value)) {
    throw new MoneyError(
      `Amount must be an integer number of paise, received ${value}. ` +
        `Use fromRupees() to convert a rupee value.`,
    );
  }
  if (Math.abs(value) > MAX_PAISE) {
    throw new MoneyError(`Amount ${value} exceeds the maximum of ${MAX_PAISE} paise`);
  }
  return value as Paise;
}

/**
 * Convert rupees to paise, rounding half-away-from-zero.
 *
 * Math.round() is wrong here: it rounds half-UP, so -0.5 becomes -0 while
 * +0.5 becomes 1. That asymmetry makes refunds disagree with sales by a paisa.
 */
export function fromRupees(rupees: number): Paise {
  if (!Number.isFinite(rupees)) {
    throw new MoneyError(`Rupee amount must be finite, received ${rupees}`);
  }
  const scaled = rupees * 100;
  const rounded = Math.sign(scaled) * Math.round(Math.abs(scaled));
  return paise(rounded === 0 ? 0 : rounded);
}

/**
 * Parse user / CSV / scanner input such as "1,234.50" or "1234.5".
 * Returns null on anything unparseable, so callers can surface a field-level
 * error instead of silently billing zero.
 */
export function parseRupees(input: string): Paise | null {
  const cleaned = input.trim().replace(/[₹\s,]/g, "");
  if (cleaned === "" || !/^-?\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  const n = Number(cleaned);
  if (!Number.isFinite(n)) return null;
  try {
    return fromRupees(n);
  } catch {
    return null;
  }
}

export const toRupees = (p: Paise): number => p / 100;

export function add(...amounts: Paise[]): Paise {
  return paise(amounts.reduce<number>((sum, a) => sum + a, 0));
}

export function subtract(a: Paise, b: Paise): Paise {
  return paise(a - b);
}

/**
 * Multiply money by a quantity or rate.
 *
 * Quantities are not always integers — loose produce sells at 0.65 kg — so the
 * product is rounded back to whole paise immediately. Rounding at each line
 * item (rather than once at the end) is what keeps the printed line totals
 * adding up to the printed bill total, which is what a customer actually
 * checks and what an auditor requires.
 */
export function multiply(amount: Paise, factor: number): Paise {
  if (!Number.isFinite(factor)) {
    throw new MoneyError(`Factor must be finite, received ${factor}`);
  }
  if (factor < 0) {
    throw new MoneyError(`Factor must not be negative, received ${factor}`);
  }
  const scaled = amount * factor;
  return paise(Math.sign(scaled) * Math.round(Math.abs(scaled)));
}

/** Percentage of an amount, e.g. `percentOf(amount, 18)` for 18% GST. */
export function percentOf(amount: Paise, percent: number): Paise {
  if (!Number.isFinite(percent) || percent < 0) {
    throw new MoneyError(`Percent must be a non-negative finite number, received ${percent}`);
  }
  const scaled = (amount * percent) / 100;
  return paise(Math.sign(scaled) * Math.round(Math.abs(scaled)));
}

export const isZero = (p: Paise): boolean => p === 0;
export const isNegative = (p: Paise): boolean => p < 0;
export const maxOf = (a: Paise, b: Paise): Paise => (a >= b ? a : b);
export const minOf = (a: Paise, b: Paise): Paise => (a <= b ? a : b);
/** Clamp to >= 0. A discount must never push a line into negative money. */
export const clampToZero = (p: Paise): Paise => (p < 0 ? ZERO : p);

/**
 * Split an amount into `parts` shares that sum EXACTLY to the original.
 *
 * Used for proportional bill-level discounts and for split payments. Naive
 * division loses or invents paise (1000 paise / 3 = 3 x 333 = 999). Here the
 * remainder is distributed one paisa at a time across the leading shares, so
 * the sum is always conserved — "largest remainder" allocation.
 */
export function allocateEvenly(amount: Paise, parts: number): Paise[] {
  if (!Number.isInteger(parts) || parts <= 0) {
    throw new MoneyError(`parts must be a positive integer, received ${parts}`);
  }
  const base = Math.trunc(amount / parts);
  let remainder = amount - base * parts;
  const step = remainder >= 0 ? 1 : -1;
  const shares: Paise[] = [];
  for (let i = 0; i < parts; i += 1) {
    const extra = remainder !== 0 ? step : 0;
    if (remainder !== 0) remainder -= step;
    shares.push(paise(base + extra));
  }
  return shares;
}

/**
 * Split an amount across weights (e.g. line-item subtotals), conserving the
 * total exactly. This is how a bill-level coupon is pushed down onto
 * individual lines so that per-line GST stays correct.
 */
export function allocateByWeight(amount: Paise, weights: number[]): Paise[] {
  if (weights.length === 0) return [];
  if (weights.some((w) => !Number.isFinite(w) || w < 0)) {
    throw new MoneyError("Weights must be non-negative finite numbers");
  }
  const totalWeight = weights.reduce((s, w) => s + w, 0);
  if (totalWeight === 0) return allocateEvenly(amount, weights.length);

  const shares: number[] = [];
  let allocated = 0;
  for (const w of weights) {
    const share = Math.trunc((amount * w) / totalWeight);
    shares.push(share);
    allocated += share;
  }
  // Hand the rounding remainder to the largest weights first, so the biggest
  // line absorbs the odd paisa rather than a 1-rupee item.
  let remainder = amount - allocated;
  const order = weights
    .map((w, i) => ({ w, i }))
    .sort((a, b) => b.w - a.w)
    .map((x) => x.i);
  let cursor = 0;
  const step = remainder >= 0 ? 1 : -1;
  while (remainder !== 0 && order.length > 0) {
    const idx = order[cursor % order.length]!;
    shares[idx] = shares[idx]! + step;
    remainder -= step;
    cursor += 1;
  }
  return shares.map((s) => paise(s));
}

/**
 * Round a bill total to the nearest 50 paise, the way Indian retail does when
 * cash is tendered (1- and 2-rupee coins circulate; 10/20 paise coins do not).
 * Returns the adjustment so the receipt can print a "Round off" line — legally
 * expected, and what keeps the drawer reconcilable.
 */
export function roundForCash(
  amount: Paise,
  nearest = 50,
): { rounded: Paise; adjustment: Paise } {
  if (!Number.isInteger(nearest) || nearest <= 0) {
    throw new MoneyError(`nearest must be a positive integer, received ${nearest}`);
  }
  const rounded = paise(Math.round(amount / nearest) * nearest);
  return { rounded, adjustment: paise(rounded - amount) };
}

/** `12345` -> `"₹123.45"`. en-IN grouping (1,23,456.78), narrow symbol. */
export function formatINR(
  amount: Paise,
  opts: { withSymbol?: boolean; locale?: string } = {},
): string {
  const { withSymbol = true, locale = "en-IN" } = opts;
  const formatter = new Intl.NumberFormat(locale, {
    style: withSymbol ? "currency" : "decimal",
    currency: "INR",
    currencyDisplay: "narrowSymbol",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return formatter.format(toRupees(amount));
}

/**
 * Compact form for dashboard tiles, in the units Indian retail actually
 * reports: thousands, lakh (1e5), crore (1e7).
 */
export function formatINRCompact(amount: Paise): string {
  const rupees = toRupees(amount);
  const abs = Math.abs(rupees);
  const sign = rupees < 0 ? "-" : "";
  const R = "₹";
  if (abs >= 1_00_00_000) return `${sign}${R}${(abs / 1_00_00_000).toFixed(2)}Cr`;
  if (abs >= 1_00_000) return `${sign}${R}${(abs / 1_00_000).toFixed(2)}L`;
  if (abs >= 1_000) return `${sign}${R}${(abs / 1_000).toFixed(1)}K`;
  return `${sign}${R}${abs.toFixed(2)}`;
}
