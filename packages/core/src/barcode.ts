/**
 * Barcode / GTIN handling
 * =======================
 *
 * Scanners are not reliable narrators. A smudged label, a curved bottle, a
 * partial read or a shopper's phone camera at a bad angle all produce digits
 * that *look* like a barcode but are not. Validating the check digit before
 * hitting the database turns "product not found, scan again" into "that read
 * was bad, rescan" — a different and much more useful message at a busy till.
 *
 * Supported symbologies:
 *   - **EAN-13 / GTIN-13** — the global default, what Indian FMCG uses
 *   - **UPC-A / GTIN-12** — North American, common on imports
 *   - **EAN-8 / GTIN-8**  — small packs where 13 digits will not fit
 *   - **GTIN-14 / ITF-14** — outer cases, seen at goods-inward
 *   - **In-store weighed labels** — the scale prints a barcode carrying a PLU
 *     and a weight or price, which must be parsed, not looked up
 */

export type GtinFormat = "GTIN_8" | "GTIN_12" | "GTIN_13" | "GTIN_14";

export interface ParsedBarcode {
  /** Digits only, upgraded to 13 where unambiguous. */
  normalized: string;
  raw: string;
  format: GtinFormat | "IN_STORE" | "UNKNOWN";
  isValid: boolean;
  /**
   * In-store scale labels embed the measurement in the barcode itself, so the
   * till must read it rather than ask the customer.
   */
  embedded?: {
    plu: string;
    /** Weight in grams, when the label encodes weight. */
    weightG?: number;
    /** Price in paise, when the label encodes price instead. */
    pricePaise?: number;
  };
  /**
   * GS1 prefix hint. 890 is India, so "is this a local product" is answerable
   * offline. Only a hint — a company can register anywhere.
   */
  countryHint?: string;
}

/**
 * GTIN mod-10 check digit.
 *
 * Weights alternate 3 and 1 from the RIGHT of the payload. Anchoring to the
 * right (rather than the left) is what makes one implementation work for 8,
 * 12, 13 and 14 digits, instead of needing four.
 */
export function computeGtinCheckDigit(digitsWithoutCheck: string): number {
  let sum = 0;
  const len = digitsWithoutCheck.length;
  for (let i = 0; i < len; i += 1) {
    const digit = digitsWithoutCheck.charCodeAt(len - 1 - i) - 48;
    if (digit < 0 || digit > 9) {
      throw new Error(`Non-digit character in barcode payload: ${digitsWithoutCheck}`);
    }
    sum += digit * (i % 2 === 0 ? 3 : 1);
  }
  return (10 - (sum % 10)) % 10;
}

export function isValidGtin(code: string): boolean {
  const digits = code.replace(/\D/g, "");
  if (![8, 12, 13, 14].includes(digits.length)) return false;
  const payload = digits.slice(0, -1);
  const expected = digits.charCodeAt(digits.length - 1) - 48;
  try {
    return computeGtinCheckDigit(payload) === expected;
  } catch {
    return false;
  }
}

/**
 * Normalise every GTIN length to 13 digits so one indexed field answers every
 * scan. UPC-A is zero-padded (that is the defined GTIN-12 -> 13 mapping);
 * GTIN-14 has its packaging-level indicator stripped when it is 0.
 *
 * EAN-8 is deliberately NOT expanded: its digits are not a subset of a 13-digit
 * code, so padding it would invent a barcode that belongs to someone else.
 */
export function normalizeGtin(code: string): string {
  const digits = code.replace(/\D/g, "");
  if (digits.length === 12) return `0${digits}`;
  if (digits.length === 14 && digits.startsWith("0")) return digits.slice(1);
  return digits;
}

/** GS1 prefix -> country. Abbreviated to the ranges a shop actually meets. */
function countryFromPrefix(gtin13: string): string | undefined {
  const p3 = Number(gtin13.slice(0, 3));
  if (Number.isNaN(p3)) return undefined;
  if (p3 >= 0 && p3 <= 139) return "United States / Canada";
  if (p3 >= 300 && p3 <= 379) return "France";
  if (p3 >= 400 && p3 <= 440) return "Germany";
  if (p3 >= 450 && p3 <= 459) return "Japan";
  if (p3 >= 490 && p3 <= 499) return "Japan";
  if (p3 >= 500 && p3 <= 509) return "United Kingdom";
  if (p3 >= 690 && p3 <= 699) return "China";
  if (p3 === 729) return "Israel";
  if (p3 >= 760 && p3 <= 769) return "Switzerland";
  if (p3 >= 800 && p3 <= 839) return "Italy";
  if (p3 >= 840 && p3 <= 849) return "Spain";
  if (p3 >= 870 && p3 <= 879) return "Netherlands";
  if (p3 >= 890 && p3 <= 890) return "India";
  if (p3 >= 893 && p3 <= 893) return "Vietnam";
  if (p3 >= 899 && p3 <= 899) return "Indonesia";
  if (p3 >= 900 && p3 <= 919) return "Austria";
  if (p3 >= 930 && p3 <= 939) return "Australia";
  // 20-29 is the reserved in-store range; handled separately.
  if (p3 >= 20 && p3 <= 29) return "In-store (restricted range)";
  return undefined;
}

/**
 * In-store weighed/priced labels.
 *
 * GS1 reserves prefixes 02 and 20-29 for retailer-internal use, which is where
 * a deli scale prints its labels. There is no global standard for the layout,
 * so the pattern is configurable per store. The default below is the common
 * Indian/European one:
 *
 *     2 F PPPPP VVVVV C
 *     |  |     |     |
 *     |  |     |     check digit
 *     |  |     value (weight in grams, or price in paise)
 *     |  5-digit PLU
 *     flag digit
 */
export interface InStorePattern {
  /** Prefixes that mark a label as store-generated. */
  prefixes: string[];
  pluStart: number;
  pluLength: number;
  valueStart: number;
  valueLength: number;
  valueMeans: "weight_g" | "price_paise";
}

export const DEFAULT_IN_STORE_PATTERN: InStorePattern = {
  prefixes: ["20", "21", "22", "23", "24", "25", "26", "27", "28", "29", "02"],
  pluStart: 2,
  pluLength: 5,
  valueStart: 7,
  valueLength: 5,
  valueMeans: "weight_g",
};

export function parseBarcode(
  raw: string,
  pattern: InStorePattern = DEFAULT_IN_STORE_PATTERN,
): ParsedBarcode {
  const digits = raw.replace(/\D/g, "");

  if (digits.length === 0) {
    return { normalized: "", raw, format: "UNKNOWN", isValid: false };
  }

  const valid = isValidGtin(digits);

  // In-store labels are checked first: they are structurally valid GTIN-13s,
  // so a plain lookup would miss and the till would reject real merchandise.
  if (digits.length === 13 && pattern.prefixes.some((p) => digits.startsWith(p))) {
    const plu = digits.slice(pattern.pluStart, pattern.pluStart + pattern.pluLength);
    const rawValue = Number(digits.slice(pattern.valueStart, pattern.valueStart + pattern.valueLength));
    const embedded: ParsedBarcode["embedded"] = { plu };
    if (Number.isFinite(rawValue)) {
      if (pattern.valueMeans === "weight_g") embedded.weightG = rawValue;
      else embedded.pricePaise = rawValue;
    }
    return {
      normalized: digits,
      raw,
      format: "IN_STORE",
      isValid: valid,
      embedded,
      countryHint: "In-store (restricted range)",
    };
  }

  const normalized = normalizeGtin(digits);
  const format: ParsedBarcode["format"] =
    digits.length === 8
      ? "GTIN_8"
      : digits.length === 12
        ? "GTIN_12"
        : digits.length === 13
          ? "GTIN_13"
          : digits.length === 14
            ? "GTIN_14"
            : "UNKNOWN";

  const result: ParsedBarcode = { normalized, raw, format, isValid: valid };
  if (normalized.length === 13) {
    const hint = countryFromPrefix(normalized);
    if (hint) result.countryHint = hint;
  }
  return result;
}

/**
 * Generate a valid GTIN-13 inside the in-store range, for products with no
 * manufacturer barcode (loose produce, in-house bakery). Deliberately uses
 * prefix 29 so a generated code can never collide with a real GS1 assignment.
 */
export function generateInStoreGtin(sequence: number): string {
  if (!Number.isInteger(sequence) || sequence < 0 || sequence > 9_999_999_999) {
    throw new Error(`sequence must be an integer in 0..9999999999, received ${sequence}`);
  }
  const payload = `29${String(sequence).padStart(10, "0")}`;
  return `${payload}${computeGtinCheckDigit(payload)}`;
}

/**
 * Classify a scanner read so the UI can respond specifically.
 *
 * A USB barcode scanner is a keyboard: it types the digits fast and presses
 * Enter. "Fast typing followed by Enter" is therefore the signal that
 * distinguishes a scan from a cashier typing in a code by hand — which lets
 * the till treat the two differently without any driver or device API.
 */
export function classifyScanInput(input: string): {
  kind: "gtin" | "in_store" | "sku" | "cart_token" | "unknown";
  value: string;
} {
  const trimmed = input.trim();
  if (trimmed.length === 0) return { kind: "unknown", value: trimmed };

  // Cart handoff QR: `AISLE-CART:<base64url claims>.<base64url mac>`.
  // The full string is returned; verifyCartToken() strips the prefix itself.
  if (/^AISLE-CART:[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]+$/.test(trimmed)) {
    return { kind: "cart_token", value: trimmed };
  }

  const digits = trimmed.replace(/\D/g, "");
  if (digits.length === trimmed.length && isValidGtin(digits)) {
    const parsed = parseBarcode(digits);
    return {
      kind: parsed.format === "IN_STORE" ? "in_store" : "gtin",
      value: parsed.normalized,
    };
  }

  // Internal SKUs look like "AIS-DRY-00142".
  if (/^[A-Z]{2,4}-[A-Z0-9]{2,6}-\d{3,8}$/i.test(trimmed)) {
    return { kind: "sku", value: trimmed.toUpperCase() };
  }

  return { kind: "unknown", value: trimmed };
}
