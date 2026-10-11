/**
 * Bill computation engine
 * =======================
 *
 * Pure, synchronous, and completely free of I/O. Given line items and
 * discounts it returns a fully-costed bill. No database, no clock, no network
 * — which is what makes it exhaustively unit-testable, and what lets the
 * cashier terminal recompute a running total on every keystroke without a
 * round trip.
 *
 * The order of operations is load-bearing and is NOT arbitrary:
 *
 *   1. Line gross        = unitPrice x quantity
 *   2. Line discount     subtracted (coupon on a specific item)
 *   3. Bill discount     allocated down onto lines *by weight*
 *   4. GST extracted     from the resulting tax-inclusive amount, per line
 *   5. Totals summed     from the per-line components
 *   6. Cash round-off    applied once, at the very end
 *
 * Step 3 is the one people get wrong. A bill-level discount must be pushed
 * down onto individual lines before tax is computed, because the lines sit in
 * different GST slabs — 100 rupees off a trolley of 5% milk and 18% biscuits
 * reduces each slab's liability by a different amount. Discounting after tax
 * produces a bill whose GST summary does not reconcile, which is a filing
 * problem, not a cosmetic one.
 *
 * Step 6 happens once, globally. Rounding each line to the nearest 50 paise
 * would drift the total away from the sum of its own printed lines.
 */

import {
  type Paise,
  ZERO,
  add,
  allocateByWeight,
  clampToZero,
  minOf,
  multiply,
  paise,
  roundForCash as roundToCash,
  subtract,
} from "../money/index";
import { extractGstFromInclusive, gstRateFor, summariseGst, type GstSummaryRow } from "../tax/index";
import type { GstSlab, SaleItem, UnitOfMeasure } from "../types/index";

export interface BillLineInput {
  productId: string;
  gtin: string | null;
  sku: string;
  name: string;
  categoryId: string;
  brandName?: string;
  hsnCode?: string;

  quantity: number;
  unitOfMeasure: UnitOfMeasure;
  /** Tax-inclusive selling price for one unit. */
  unitPrice: Paise;
  /** Legal ceiling. A line priced above MRP is rejected outright. */
  mrp: Paise;
  gstSlab: GstSlab;

  /** Discount on this line only, in money (not a percentage). */
  lineDiscount?: Paise;
  /**
   * The part of `lineDiscount` a person typed in, as opposed to a configured
   * promotion. Only manual discounts trigger the "needs approval" warning —
   * a store-run Buy-2-Get-1 is pre-approved by definition. Defaults to the
   * whole line discount when omitted.
   */
  manualDiscount?: Paise;
  discountReason?: string;
  promotionIds?: string[];

  batchId?: string | null;
  expiryDate?: Date | null;
  capturedVia: SaleItem["capturedVia"];
}

export interface BillInput {
  lines: BillLineInput[];
  /** Bill-wide discount in money; allocated across lines by weight. */
  billDiscount?: Paise;
  billDiscountReason?: string;
  /** Carry bags are taxable merchandise in India, not a free courtesy. */
  bags?: { count: number; unitPrice: Paise; gstSlab: GstSlab; hsnCode?: string };
  /** Intra-state -> CGST+SGST; inter-state -> IGST. */
  isInterState: boolean;
  /** Round the grand total to the nearest 50 paise (cash convention). */
  applyCashRounding?: boolean;
  cashRoundingNearest?: number;
}

export interface ComputedBillLine {
  lineNo: number;
  productId: string;
  gtin: string | null;
  sku: string;
  name: string;
  categoryId: string;
  brandName?: string;
  hsnCode?: string;

  quantity: number;
  unitOfMeasure: UnitOfMeasure;
  unitPrice: Paise;
  mrp: Paise;

  /** unitPrice x quantity, before any discount. */
  grossAmount: Paise;
  /** Discount attached directly to this line. */
  lineDiscount: Paise;
  /** This line's share of the bill-level discount. */
  allocatedBillDiscount: Paise;
  /** lineDiscount + allocatedBillDiscount */
  discount: Paise;
  discountReason?: string;
  promotionIds?: string[];

  /** What the customer pays for this line, tax inside. */
  netAmount: Paise;
  taxableValue: Paise;
  gstSlab: GstSlab;
  gstRate: number;
  cgst: Paise;
  sgst: Paise;
  igst: Paise;
  taxAmount: Paise;
  /** Equals netAmount. Kept explicit so the receipt renderer cannot mix them up. */
  lineTotal: Paise;

  /** MRP x quantity - netAmount. The "you saved" figure on the receipt. */
  savings: Paise;

  batchId?: string | null;
  expiryDate?: Date | null;
  capturedVia: SaleItem["capturedVia"];
}

export interface ComputedBill {
  lines: ComputedBillLine[];
  /** Carry bags, kept separate so they never pollute product analytics. */
  bagLine: ComputedBillLine | null;

  itemCount: number;
  /** Distinct lines, which is what a cashier verifies against the trolley. */
  lineCount: number;
  /** Sum of quantities, fractional for weighed goods. */
  totalQuantity: number;

  grossSubtotal: Paise;
  itemDiscountTotal: Paise;
  billDiscountTotal: Paise;
  discountTotal: Paise;

  taxableTotal: Paise;
  cgstTotal: Paise;
  sgstTotal: Paise;
  igstTotal: Paise;
  taxTotal: Paise;

  /** Signed adjustment from cash rounding; printed on the receipt. */
  roundOff: Paise;
  grandTotal: Paise;
  /** Total MRP minus what was actually charged. */
  totalSavings: Paise;

  /** Tax grouped by slab — the table a GST invoice must show. */
  gstSummary: GstSummaryRow[];

  /** Non-fatal advisories for the cashier (expiry, price change, big discount). */
  warnings: BillWarning[];
}

export interface BillWarning {
  code:
    | "price_above_mrp"
    | "expiring_soon"
    | "expired"
    | "large_discount"
    | "zero_quantity"
    | "fractional_quantity_on_piece"
    | "discount_exceeds_line";
  severity: "info" | "warning" | "error";
  message: string;
  lineNo?: number;
  productId?: string;
}

export class BillError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly lineNo?: number,
  ) {
    super(message);
    this.name = "BillError";
  }
}

const EXPIRY_WARNING_DAYS = 7;
/** Above this share of a line, a discount needs supervisor approval. */
const LARGE_DISCOUNT_THRESHOLD = 0.3;

export function computeBill(input: BillInput): ComputedBill {
  const warnings: BillWarning[] = [];
  const now = new Date();

  // -- Stage 1: validate, and compute gross and line-level discount ---------
  interface Stage1 {
    src: BillLineInput;
    lineNo: number;
    grossAmount: Paise;
    lineDiscount: Paise;
    /** gross - lineDiscount; the weight for bill-discount allocation. */
    afterLineDiscount: Paise;
  }

  const stage1: Stage1[] = [];
  let lineNo = 0;

  for (const src of input.lines) {
    lineNo += 1;

    if (!Number.isFinite(src.quantity) || src.quantity <= 0) {
      throw new BillError(
        `Line ${lineNo} (${src.name}): quantity must be greater than zero, received ${src.quantity}`,
        "invalid_quantity",
        lineNo,
      );
    }

    // Discrete goods cannot sell fractionally — 2.5 tubes of toothpaste is a
    // till-operator slip, not a sale.
    if (src.unitOfMeasure === "piece" && !Number.isInteger(src.quantity)) {
      throw new BillError(
        `Line ${lineNo} (${src.name}): "${src.unitOfMeasure}" items must have a whole-number quantity, received ${src.quantity}`,
        "fractional_quantity_on_piece",
        lineNo,
      );
    }

    // Selling above the printed MRP is illegal under the Legal Metrology Act.
    // This is an error, not a warning — the bill must not be completable.
    if (src.mrp > 0 && src.unitPrice > src.mrp) {
      throw new BillError(
        `Line ${lineNo} (${src.name}): selling price cannot exceed the printed MRP`,
        "price_above_mrp",
        lineNo,
      );
    }

    const grossAmount = multiply(src.unitPrice, src.quantity);
    const requestedDiscount = src.lineDiscount ?? ZERO;

    if (requestedDiscount < 0) {
      throw new BillError(
        `Line ${lineNo} (${src.name}): discount cannot be negative`,
        "negative_discount",
        lineNo,
      );
    }

    // Clamp rather than throw: a percentage promotion on a rounded price can
    // legitimately land a paisa over, and refusing the sale would be absurd.
    const lineDiscount = minOf(requestedDiscount, grossAmount);
    if (requestedDiscount > grossAmount) {
      warnings.push({
        code: "discount_exceeds_line",
        severity: "warning",
        message: `Discount on "${src.name}" was capped at the line value`,
        lineNo,
        productId: src.productId,
      });
    }

    const manualPart = minOf(src.manualDiscount ?? lineDiscount, lineDiscount);
    if (grossAmount > 0 && manualPart / grossAmount > LARGE_DISCOUNT_THRESHOLD) {
      warnings.push({
        code: "large_discount",
        severity: "warning",
        message: `Discount on "${src.name}" exceeds ${Math.round(LARGE_DISCOUNT_THRESHOLD * 100)}% and may need approval`,
        lineNo,
        productId: src.productId,
      });
    }

    if (src.expiryDate) {
      const daysLeft = Math.floor((src.expiryDate.getTime() - now.getTime()) / 86_400_000);
      if (daysLeft < 0) {
        warnings.push({
          code: "expired",
          severity: "error",
          message: `"${src.name}" expired ${Math.abs(daysLeft)} day(s) ago — remove from the bill`,
          lineNo,
          productId: src.productId,
        });
      } else if (daysLeft <= EXPIRY_WARNING_DAYS) {
        warnings.push({
          code: "expiring_soon",
          severity: "warning",
          message: `"${src.name}" expires in ${daysLeft} day(s)`,
          lineNo,
          productId: src.productId,
        });
      }
    }

    stage1.push({
      src,
      lineNo,
      grossAmount,
      lineDiscount,
      afterLineDiscount: subtract(grossAmount, lineDiscount),
    });
  }

  // -- Stage 2: allocate the bill-level discount onto lines ----------------
  // Weighted by post-line-discount value, so a bigger line absorbs a bigger
  // share, and capped at the discountable total so the bill cannot go negative.
  const discountableTotal = add(...stage1.map((l) => l.afterLineDiscount), ZERO);
  const requestedBillDiscount = clampToZero(input.billDiscount ?? ZERO);
  const billDiscount = minOf(requestedBillDiscount, discountableTotal);

  const allocations =
    billDiscount > 0
      ? allocateByWeight(billDiscount, stage1.map((l) => l.afterLineDiscount))
      : stage1.map(() => ZERO);

  // -- Stage 3: extract GST per line ---------------------------------------
  const lines: ComputedBillLine[] = stage1.map((l, idx) => {
    const allocatedBillDiscount = allocations[idx] ?? ZERO;
    const discount = add(l.lineDiscount, allocatedBillDiscount);
    const netAmount = subtract(l.grossAmount, discount);

    const tax = extractGstFromInclusive(netAmount, l.src.gstSlab, input.isInterState);
    const mrpTotal = multiply(l.src.mrp, l.src.quantity);

    return {
      lineNo: l.lineNo,
      productId: l.src.productId,
      gtin: l.src.gtin,
      sku: l.src.sku,
      name: l.src.name,
      categoryId: l.src.categoryId,
      ...(l.src.brandName ? { brandName: l.src.brandName } : {}),
      ...(l.src.hsnCode ? { hsnCode: l.src.hsnCode } : {}),
      quantity: l.src.quantity,
      unitOfMeasure: l.src.unitOfMeasure,
      unitPrice: l.src.unitPrice,
      mrp: l.src.mrp,
      grossAmount: l.grossAmount,
      lineDiscount: l.lineDiscount,
      allocatedBillDiscount,
      discount,
      ...(l.src.discountReason ? { discountReason: l.src.discountReason } : {}),
      ...(l.src.promotionIds ? { promotionIds: l.src.promotionIds } : {}),
      netAmount,
      taxableValue: tax.taxableValue,
      gstSlab: l.src.gstSlab,
      gstRate: tax.rate,
      cgst: tax.cgst,
      sgst: tax.sgst,
      igst: tax.igst,
      taxAmount: tax.total,
      lineTotal: netAmount,
      savings: clampToZero(subtract(mrpTotal, netAmount)),
      batchId: l.src.batchId ?? null,
      expiryDate: l.src.expiryDate ?? null,
      capturedVia: l.src.capturedVia,
    };
  });

  // -- Stage 4: carry bags --------------------------------------------------
  let bagLine: ComputedBillLine | null = null;
  if (input.bags && input.bags.count > 0) {
    if (!Number.isInteger(input.bags.count) || input.bags.count < 0) {
      throw new BillError(
        `Bag count must be a non-negative integer, received ${input.bags.count}`,
        "invalid_bag_count",
      );
    }
    const grossAmount = multiply(input.bags.unitPrice, input.bags.count);
    const tax = extractGstFromInclusive(grossAmount, input.bags.gstSlab, input.isInterState);
    bagLine = {
      lineNo: lines.length + 1,
      productId: "__BAG__",
      gtin: null,
      sku: "AIS-BAG-000001",
      name: input.bags.count > 1 ? `Carry bags (${input.bags.count})` : "Carry bag",
      categoryId: "__NON_MERCHANDISE__",
      ...(input.bags.hsnCode ? { hsnCode: input.bags.hsnCode } : {}),
      quantity: input.bags.count,
      unitOfMeasure: "piece",
      unitPrice: input.bags.unitPrice,
      mrp: input.bags.unitPrice,
      grossAmount,
      lineDiscount: ZERO,
      allocatedBillDiscount: ZERO,
      discount: ZERO,
      netAmount: grossAmount,
      taxableValue: tax.taxableValue,
      gstSlab: input.bags.gstSlab,
      gstRate: tax.rate,
      cgst: tax.cgst,
      sgst: tax.sgst,
      igst: tax.igst,
      taxAmount: tax.total,
      lineTotal: grossAmount,
      savings: ZERO,
      batchId: null,
      expiryDate: null,
      capturedVia: "manual",
    };
  }

  // -- Stage 5: totals, summed from the per-line components -----------------
  // Deriving totals from lines (rather than recomputing from the raw input)
  // is what guarantees the printed lines add up to the printed total.
  const allLines = bagLine ? [...lines, bagLine] : lines;

  const grossSubtotal = add(...allLines.map((l) => l.grossAmount), ZERO);
  const itemDiscountTotal = add(...allLines.map((l) => l.lineDiscount), ZERO);
  const billDiscountTotal = add(...allLines.map((l) => l.allocatedBillDiscount), ZERO);
  const taxableTotal = add(...allLines.map((l) => l.taxableValue), ZERO);
  const cgstTotal = add(...allLines.map((l) => l.cgst), ZERO);
  const sgstTotal = add(...allLines.map((l) => l.sgst), ZERO);
  const igstTotal = add(...allLines.map((l) => l.igst), ZERO);
  const taxTotal = add(cgstTotal, sgstTotal, igstTotal);
  const netTotal = add(...allLines.map((l) => l.netAmount), ZERO);

  // -- Stage 6: cash rounding, once, at the end ----------------------------
  const { rounded, adjustment } =
    input.applyCashRounding === false
      ? { rounded: netTotal, adjustment: ZERO }
      : roundToCash(netTotal, input.cashRoundingNearest ?? 50);

  return {
    lines,
    bagLine,
    itemCount: lines.length,
    lineCount: allLines.length,
    totalQuantity: lines.reduce((s, l) => s + l.quantity, 0),
    grossSubtotal,
    itemDiscountTotal,
    billDiscountTotal,
    discountTotal: add(itemDiscountTotal, billDiscountTotal),
    taxableTotal,
    cgstTotal,
    sgstTotal,
    igstTotal,
    taxTotal,
    roundOff: adjustment,
    grandTotal: rounded,
    totalSavings: add(...allLines.map((l) => l.savings), ZERO),
    gstSummary: summariseGst(allLines),
    warnings,
  };
}

/**
 * Self-check that the bill is internally consistent.
 *
 * Called before a bill is committed. It is cheap, and it converts a silent
 * accounting drift into a loud failure at the only moment it can still be
 * fixed. The three identities below are exactly what an auditor recomputes.
 */
export function assertBillBalances(bill: ComputedBill): void {
  const allLines = bill.bagLine ? [...bill.lines, bill.bagLine] : bill.lines;

  for (const line of allLines) {
    const expected = add(line.taxableValue, line.taxAmount);
    if (expected !== line.netAmount) {
      throw new BillError(
        `Line ${line.lineNo} (${line.name}) does not balance: taxable ${line.taxableValue} + tax ${line.taxAmount} != net ${line.netAmount}`,
        "line_imbalance",
        line.lineNo,
      );
    }
    const components = add(line.cgst, line.sgst, line.igst);
    if (components !== line.taxAmount) {
      throw new BillError(
        `Line ${line.lineNo} (${line.name}): CGST+SGST+IGST (${components}) != tax total (${line.taxAmount})`,
        "tax_split_imbalance",
        line.lineNo,
      );
    }
  }

  const netFromLines = add(...allLines.map((l) => l.netAmount), ZERO);
  const expectedGrand = paise(netFromLines + bill.roundOff);
  if (expectedGrand !== bill.grandTotal) {
    throw new BillError(
      `Bill does not balance: lines ${netFromLines} + round-off ${bill.roundOff} != grand total ${bill.grandTotal}`,
      "bill_imbalance",
    );
  }
}

/** Does the bill have anything that must be cleared before payment? */
export const hasBlockingWarnings = (bill: ComputedBill): boolean =>
  bill.warnings.some((w) => w.severity === "error");

/**
 * Lightweight estimate for the shopper's phone.
 *
 * Deliberately NOT the full bill: at cart time there is no register, no
 * place-of-supply and no batch allocation, so promising an exact total would
 * be a promise we cannot keep. Intra-state is assumed because a walk-in
 * grocery sale always is.
 */
export function estimateCartTotals(
  lines: Array<{ unitPrice: Paise; quantity: number; gstSlab: GstSlab }>,
): { subtotal: Paise; estimatedTax: Paise; estimatedTotal: Paise; itemCount: number } {
  let subtotal = ZERO;
  let estimatedTax = ZERO;

  for (const line of lines) {
    const gross = multiply(line.unitPrice, line.quantity);
    subtotal = add(subtotal, gross);
    const tax = extractGstFromInclusive(gross, line.gstSlab, false);
    estimatedTax = add(estimatedTax, tax.total);
  }

  return {
    subtotal,
    estimatedTax,
    // Prices are already tax-inclusive, so the total IS the subtotal. The tax
    // figure is shown for transparency, never added again.
    estimatedTotal: subtotal,
    itemCount: lines.length,
  };
}

export { gstRateFor };
