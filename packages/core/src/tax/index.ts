/**
 * GST (India) tax engine
 * ======================
 *
 * The one thing that trips up most POS implementations: **Indian retail
 * shelf prices are tax-INCLUSIVE.** A 500 ml Amul Gold carton marked at 33
 * rupees costs the customer exactly 33 rupees. GST is *inside* that number.
 *
 * So tax is not added on top — it is **backed out**:
 *
 *     taxableValue = sellingPrice * 100 / (100 + rate)
 *     taxAmount    = sellingPrice - taxableValue
 *
 * Getting the direction wrong (adding 18% on top of an inclusive price)
 * overcharges every customer by the tax on the tax, which is both a refund
 * liability and a compliance problem.
 *
 * The tax then splits by place of supply:
 *
 *   - **Intra-state** (store state == customer state): CGST + SGST, half each.
 *     This is essentially every walk-in grocery sale.
 *   - **Inter-state**: a single IGST at the full rate.
 *
 * The halving is done with exact allocation, so CGST + SGST always equals the
 * total tax to the paisa. `taxAmount / 2` would silently lose a paisa on every
 * odd amount, and those paise accumulate into a GSTR-1 filing mismatch.
 */

import {
  type Paise,
  ZERO,
  add,
  allocateEvenly,
  paise,
  subtract,
} from "../money/index";
import type { GstSlab } from "../types/index";

/** Statutory rate per slab. A rate change edits this table and nothing else. */
export const GST_RATES: Readonly<Record<GstSlab, number>> = Object.freeze({
  EXEMPT: 0,
  GST_0: 0,
  GST_5: 5,
  GST_12: 12,
  GST_18: 18,
  GST_28: 28,
});

export const gstRateFor = (slab: GstSlab): number => GST_RATES[slab];

/**
 * Human label for the receipt and the GST summary table.
 * EXEMPT and GST_0 are legally distinct (nil-rated vs exempt) even though both
 * collect nothing, so they are reported separately.
 */
export const GST_SLAB_LABELS: Readonly<Record<GstSlab, string>> = Object.freeze({
  EXEMPT: "Exempt",
  GST_0: "0%",
  GST_5: "5%",
  GST_12: "12%",
  GST_18: "18%",
  GST_28: "28%",
});

export interface TaxBreakdown {
  /** Pre-tax value (the "assessable value" on a GST invoice). */
  taxableValue: Paise;
  rate: number;
  cgst: Paise;
  sgst: Paise;
  igst: Paise;
  /** cgst + sgst + igst */
  total: Paise;
  /** taxableValue + total — equals the inclusive amount we started from. */
  grossValue: Paise;
}

/**
 * Back GST out of a tax-inclusive amount.
 *
 * @param inclusiveAmount The amount the customer actually pays for this line,
 *   already net of discount. Discount must be applied BEFORE tax is extracted,
 *   because GST is owed on the consideration actually received, not on list
 *   price.
 */
export function extractGstFromInclusive(
  inclusiveAmount: Paise,
  slab: GstSlab,
  isInterState: boolean,
): TaxBreakdown {
  const rate = gstRateFor(slab);

  // Nil-rated or exempt: everything is taxable value, no tax component.
  if (rate === 0 || inclusiveAmount === 0) {
    return {
      taxableValue: inclusiveAmount,
      rate,
      cgst: ZERO,
      sgst: ZERO,
      igst: ZERO,
      total: ZERO,
      grossValue: inclusiveAmount,
    };
  }

  // Round the taxable value, then derive tax by subtraction. Deriving BOTH by
  // rounding independently can make the two disagree with the gross by a
  // paisa; subtraction guarantees taxableValue + tax == inclusiveAmount.
  const taxableValue = paise(Math.round((inclusiveAmount * 100) / (100 + rate)));
  const taxAmount = subtract(inclusiveAmount, taxableValue);

  if (isInterState) {
    return {
      taxableValue,
      rate,
      cgst: ZERO,
      sgst: ZERO,
      igst: taxAmount,
      total: taxAmount,
      grossValue: inclusiveAmount,
    };
  }

  // Exact halving: the odd paisa goes to CGST, deterministically.
  const [cgst, sgst] = allocateEvenly(taxAmount, 2) as [Paise, Paise];
  return {
    taxableValue,
    rate,
    cgst,
    sgst,
    igst: ZERO,
    total: taxAmount,
    grossValue: inclusiveAmount,
  };
}

/**
 * Add GST on top of an exclusive amount. Not used for shelf-priced goods, but
 * required for B2B invoicing and for service charges quoted pre-tax.
 */
export function addGstToExclusive(
  exclusiveAmount: Paise,
  slab: GstSlab,
  isInterState: boolean,
): TaxBreakdown {
  const rate = gstRateFor(slab);
  if (rate === 0 || exclusiveAmount === 0) {
    return {
      taxableValue: exclusiveAmount,
      rate,
      cgst: ZERO,
      sgst: ZERO,
      igst: ZERO,
      total: ZERO,
      grossValue: exclusiveAmount,
    };
  }
  const taxAmount = paise(Math.round((exclusiveAmount * rate) / 100));
  if (isInterState) {
    return {
      taxableValue: exclusiveAmount,
      rate,
      cgst: ZERO,
      sgst: ZERO,
      igst: taxAmount,
      total: taxAmount,
      grossValue: add(exclusiveAmount, taxAmount),
    };
  }
  const [cgst, sgst] = allocateEvenly(taxAmount, 2) as [Paise, Paise];
  return {
    taxableValue: exclusiveAmount,
    rate,
    cgst,
    sgst,
    igst: ZERO,
    total: taxAmount,
    grossValue: add(exclusiveAmount, taxAmount),
  };
}

/**
 * HSN-wise tax summary, grouped by slab.
 *
 * A compliant Indian tax invoice must show tax grouped by rate, not just one
 * total — this produces exactly that table, and it is also what feeds GSTR-1.
 */
export interface GstSummaryRow {
  slab: GstSlab;
  rate: number;
  label: string;
  taxableValue: Paise;
  cgst: Paise;
  sgst: Paise;
  igst: Paise;
  total: Paise;
}

export function summariseGst(
  lines: Array<{ gstSlab: GstSlab; taxableValue: Paise; cgst: Paise; sgst: Paise; igst: Paise }>,
): GstSummaryRow[] {
  const bySlab = new Map<GstSlab, GstSummaryRow>();

  for (const line of lines) {
    const existing = bySlab.get(line.gstSlab);
    if (existing) {
      existing.taxableValue = add(existing.taxableValue, line.taxableValue);
      existing.cgst = add(existing.cgst, line.cgst);
      existing.sgst = add(existing.sgst, line.sgst);
      existing.igst = add(existing.igst, line.igst);
      existing.total = add(existing.cgst, existing.sgst, existing.igst);
    } else {
      bySlab.set(line.gstSlab, {
        slab: line.gstSlab,
        rate: gstRateFor(line.gstSlab),
        label: GST_SLAB_LABELS[line.gstSlab],
        taxableValue: line.taxableValue,
        cgst: line.cgst,
        sgst: line.sgst,
        igst: line.igst,
        total: add(line.cgst, line.sgst, line.igst),
      });
    }
  }

  // Ascending by rate, which is the conventional order on a printed invoice.
  return [...bySlab.values()].sort((a, b) => a.rate - b.rate);
}

/**
 * Is this an inter-state supply? Compares the store's state code with the
 * customer's place of supply. A walk-in sale has no declared customer state,
 * so it defaults to intra-state — which is correct: the supply happens at the
 * counter, in the store's own state.
 */
export function isInterStateSupply(
  storeStateCode: string,
  customerStateCode?: string | null,
): boolean {
  if (!customerStateCode) return false;
  return storeStateCode.trim() !== customerStateCode.trim();
}

/**
 * Structural validation of a GSTIN.
 *
 * Format: 2 digits state code, 10-char PAN, 1 entity digit, 1 fixed 'Z',
 * 1 checksum. The checksum is a weighted mod-36 over base-36 digits; verifying
 * it catches transposed characters that a regex alone would accept.
 */
const GSTIN_ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";

/** The 15th GSTIN character, computed from the first 14. */
export function gstinCheckChar(first14: string): string {
  const value = first14.toUpperCase();
  let sum = 0;
  for (let i = 0; i < 14; i += 1) {
    const codePoint = GSTIN_ALPHABET.indexOf(value[i]!);
    if (codePoint < 0) throw new Error(`Invalid GSTIN character at position ${i + 1}`);
    // Alternating weights 1,2,1,2... then fold the overflow digit back in.
    const weighted = codePoint * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(weighted / 36) + (weighted % 36);
  }
  return GSTIN_ALPHABET[(36 - (sum % 36)) % 36]!;
}

export function isValidGstin(gstin: string): boolean {
  const value = gstin.trim().toUpperCase();
  if (!/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[0-9A-Z]{1}Z[0-9A-Z]{1}$/.test(value)) {
    return false;
  }
  try {
    return gstinCheckChar(value.slice(0, 14)) === value[14];
  } catch {
    return false;
  }
}

/** Indian state/UT codes, used for the place-of-supply field on an invoice. */
export const STATE_CODES: Readonly<Record<string, string>> = Object.freeze({
  "01": "Jammu & Kashmir",
  "02": "Himachal Pradesh",
  "03": "Punjab",
  "04": "Chandigarh",
  "05": "Uttarakhand",
  "06": "Haryana",
  "07": "Delhi",
  "08": "Rajasthan",
  "09": "Uttar Pradesh",
  "10": "Bihar",
  "11": "Sikkim",
  "12": "Arunachal Pradesh",
  "13": "Nagaland",
  "14": "Manipur",
  "15": "Mizoram",
  "16": "Tripura",
  "17": "Meghalaya",
  "18": "Assam",
  "19": "West Bengal",
  "20": "Jharkhand",
  "21": "Odisha",
  "22": "Chhattisgarh",
  "23": "Madhya Pradesh",
  "24": "Gujarat",
  "26": "Dadra & Nagar Haveli and Daman & Diu",
  "27": "Maharashtra",
  "29": "Karnataka",
  "30": "Goa",
  "31": "Lakshadweep",
  "32": "Kerala",
  "33": "Tamil Nadu",
  "34": "Puducherry",
  "35": "Andaman & Nicobar Islands",
  "36": "Telangana",
  "37": "Andhra Pradesh",
  "38": "Ladakh",
  "97": "Other Territory",
});
