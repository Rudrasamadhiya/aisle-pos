import { test, describe } from "node:test";
import assert from "node:assert/strict";

import {
  fromRupees,
  paise,
  allocateEvenly,
  allocateByWeight,
  roundForCash,
  parseRupees,
  formatINRCompact,
} from "./money/index";
import { extractGstFromInclusive, isValidGstin, summariseGst } from "./tax/index";
import { computeBill, assertBillBalances, BillError, type BillLineInput } from "./cart/index";
import { isValidGtin, computeGtinCheckDigit, parseBarcode, generateInStoreGtin, classifyScanInput } from "./barcode";
import { encodeCartToken, verifyCartToken } from "./tokens/index";
import { evaluatePromotions } from "./pricing/index";
import { pointsEarned, tierForLifetimeSpend, maxRedeemable } from "./loyalty/index";
import { ulid, ulidTimestamp, financialYearCode, formatBillNumber } from "./ids";
import { parseQuantity } from "./enrichment/index";
import type { Promotion } from "./types/index";

const SECRET = "x".repeat(48);

describe("money", () => {
  test("fromRupees avoids float drift", () => {
    assert.equal(fromRupees(0.1 + 0.2), 30);
    assert.equal(fromRupees(19.99), 1999);
    assert.equal(fromRupees(-0.005), -1); // half away from zero
    assert.equal(fromRupees(0.005), 1);
  });

  test("paise rejects fractions", () => {
    assert.throws(() => paise(10.5));
  });

  test("allocateEvenly conserves the total", () => {
    const shares = allocateEvenly(paise(1000), 3);
    assert.deepEqual(shares, [334, 333, 333]);
    assert.equal(shares.reduce((a, b) => a + b, 0), 1000);
  });

  test("allocateByWeight conserves the total", () => {
    const shares = allocateByWeight(paise(10001), [1, 2, 3, 4]);
    assert.equal(shares.reduce((a, b) => a + b, 0), 10001);
  });

  test("cash rounding to 50 paise", () => {
    assert.deepEqual(roundForCash(paise(12370)), { rounded: 12350, adjustment: -20 });
    assert.deepEqual(roundForCash(paise(12380)), { rounded: 12400, adjustment: 20 });
  });

  test("parseRupees handles Indian grouping and garbage", () => {
    assert.equal(parseRupees("1,23,456.78"), 12345678);
    assert.equal(parseRupees("abc"), null);
    assert.equal(parseRupees("1.234"), null);
  });

  test("compact formatting uses lakh/crore", () => {
    assert.equal(formatINRCompact(paise(2_50_000_00)), "₹2.50L");
    assert.equal(formatINRCompact(paise(3_00_00_000_00)), "₹3.00Cr");
  });
});

describe("gst", () => {
  test("backs tax out of an inclusive price", () => {
    // 118 inclusive at 18% => 100 taxable + 18 tax
    const t = extractGstFromInclusive(paise(11800), "GST_18", false);
    assert.equal(t.taxableValue, 10000);
    assert.equal(t.total, 1800);
    assert.equal(t.cgst, 900);
    assert.equal(t.sgst, 900);
    assert.equal(t.taxableValue + t.total, 11800);
  });

  test("odd tax amounts still split exactly", () => {
    const t = extractGstFromInclusive(paise(3300), "GST_5", false);
    assert.equal(t.cgst + t.sgst, t.total);
    assert.equal(t.taxableValue + t.total, 3300);
  });

  test("inter-state uses IGST only", () => {
    const t = extractGstFromInclusive(paise(11800), "GST_18", true);
    assert.equal(t.igst, 1800);
    assert.equal(t.cgst, 0);
  });

  test("GSTIN checksum", () => {
    assert.equal(isValidGstin("29AAGCB7383J1Z4"), true);
    assert.equal(isValidGstin("29AAGCB7383J1Z5"), false);
  });

  test("summary groups by slab", () => {
    const rows = summariseGst([
      { gstSlab: "GST_5", taxableValue: paise(100), cgst: paise(3), sgst: paise(2), igst: paise(0) },
      { gstSlab: "GST_5", taxableValue: paise(200), cgst: paise(5), sgst: paise(5), igst: paise(0) },
      { gstSlab: "GST_18", taxableValue: paise(100), cgst: paise(9), sgst: paise(9), igst: paise(0) },
    ]);
    assert.equal(rows.length, 2);
    assert.equal(rows[0]!.taxableValue, 300);
  });
});

const line = (over: Partial<BillLineInput> = {}): BillLineInput => ({
  productId: "p1",
  gtin: "8901262150125",
  sku: "AIS-DRY-000001",
  name: "Amul Gold Milk 500ml",
  categoryId: "c1",
  quantity: 2,
  unitOfMeasure: "piece",
  unitPrice: paise(3300),
  mrp: paise(3300),
  gstSlab: "GST_0",
  capturedVia: "scan",
  ...over,
});

describe("bill engine", () => {
  test("simple bill balances", () => {
    const bill = computeBill({
      lines: [line(), line({ productId: "p2", name: "Parle-G", unitPrice: paise(1000), mrp: paise(1000), gstSlab: "GST_18", quantity: 3 })],
      isInterState: false,
    });
    assert.equal(bill.grossSubtotal, 6600 + 3000);
    assertBillBalances(bill);
  });

  test("bill discount is pushed down onto lines across slabs", () => {
    const bill = computeBill({
      lines: [
        line({ unitPrice: paise(10000), mrp: paise(10000), gstSlab: "GST_5", quantity: 1 }),
        line({ productId: "p2", unitPrice: paise(30000), mrp: paise(30000), gstSlab: "GST_18", quantity: 1 }),
      ],
      billDiscount: paise(4000),
      isInterState: false,
      applyCashRounding: false,
    });
    assert.equal(bill.billDiscountTotal, 4000);
    assert.equal(bill.lines[0]!.allocatedBillDiscount, 1000);
    assert.equal(bill.lines[1]!.allocatedBillDiscount, 3000);
    assert.equal(bill.grandTotal, 36000);
    assertBillBalances(bill);
  });

  test("refuses price above MRP", () => {
    assert.throws(
      () => computeBill({ lines: [line({ unitPrice: paise(3500) })], isInterState: false }),
      (e: unknown) => e instanceof BillError && e.code === "price_above_mrp",
    );
  });

  test("refuses fractional pieces but allows fractional kg", () => {
    assert.throws(() => computeBill({ lines: [line({ quantity: 1.5 })], isInterState: false }));
    const bill = computeBill({
      lines: [line({ quantity: 0.65, unitOfMeasure: "kg", unitPrice: paise(4000), mrp: paise(4000) })],
      isInterState: false,
      applyCashRounding: false,
    });
    assert.equal(bill.grandTotal, 2600);
  });

  test("bags are taxable lines", () => {
    const bill = computeBill({
      lines: [line()],
      bags: { count: 2, unitPrice: paise(500), gstSlab: "GST_18" },
      isInterState: false,
    });
    assert.ok(bill.bagLine);
    assert.ok(bill.bagLine!.taxAmount > 0);
    assertBillBalances(bill);
  });

  test("expired goods raise a blocking warning", () => {
    const bill = computeBill({
      lines: [line({ expiryDate: new Date(Date.now() - 3 * 86_400_000) })],
      isInterState: false,
    });
    assert.ok(bill.warnings.some((w) => w.code === "expired" && w.severity === "error"));
  });

  test("fuzz: random bills always balance", () => {
    const slabs = ["GST_0", "GST_5", "GST_12", "GST_18", "GST_28"] as const;
    for (let i = 0; i < 500; i += 1) {
      const n = 1 + Math.floor(Math.random() * 12);
      const lines = Array.from({ length: n }, (_, j) => {
        const price = paise(100 + Math.floor(Math.random() * 99_900));
        return line({
          productId: `p${j}`,
          quantity: 1 + Math.floor(Math.random() * 5),
          unitPrice: price,
          mrp: price,
          gstSlab: slabs[Math.floor(Math.random() * slabs.length)]!,
          lineDiscount: paise(Math.floor(Math.random() * 500)),
        });
      });
      const bill = computeBill({
        lines,
        billDiscount: paise(Math.floor(Math.random() * 5000)),
        isInterState: Math.random() > 0.8,
      });
      assertBillBalances(bill);
    }
  });
});

describe("barcode", () => {
  test("check digit for a real Indian EAN-13", () => {
    assert.equal(computeGtinCheckDigit("890126215012"), 5);
    assert.equal(isValidGtin("8901262150125"), true);
    assert.equal(isValidGtin("8901262150126"), false);
  });

  test("UPC-A normalises to 13 digits", () => {
    const p = parseBarcode("036000291452");
    assert.equal(p.normalized, "0036000291452");
    assert.equal(p.isValid, true);
  });

  test("in-store weighed labels are parsed", () => {
    const payload = "210012300750";
    const code = payload + computeGtinCheckDigit(payload);
    const p = parseBarcode(code);
    assert.equal(p.format, "IN_STORE");
    assert.equal(p.embedded?.plu, "00123");
    assert.equal(p.embedded?.weightG, 750);
  });

  test("generated in-store codes are valid and in range 29", () => {
    const g = generateInStoreGtin(42);
    assert.equal(isValidGtin(g), true);
    assert.ok(g.startsWith("29"));
  });

  test("classifies scan input", () => {
    assert.equal(classifyScanInput("8901262150125").kind, "gtin");
    assert.equal(classifyScanInput("ais-dry-000142").kind, "sku");
    assert.equal(classifyScanInput("AISLE-CART:abcdefghijklmnopqrstuvwxyz.sig").kind, "cart_token");
  });
});

describe("cart tokens", () => {
  const claims = { tokenId: "T1", cartId: "C1", storeId: "S1", expiresAt: Math.floor(Date.now() / 1000) + 60 };

  test("round-trips", () => {
    const tok = encodeCartToken(claims, SECRET);
    const v = verifyCartToken(tok, SECRET, { expectedStoreId: "S1" });
    assert.equal(v.ok, true);
  });

  test("rejects tampering", () => {
    const tok = encodeCartToken(claims, SECRET);
    const forged = encodeCartToken({ ...claims, cartId: "C2" }, "y".repeat(48));
    const mixed = tok.slice(0, tok.lastIndexOf(".")) + forged.slice(forged.lastIndexOf("."));
    const v = verifyCartToken(mixed, SECRET);
    assert.equal(v.ok, false);
    if (!v.ok) assert.equal(v.reason, "bad_signature");
  });

  test("rejects expiry and wrong store", () => {
    const expired = encodeCartToken({ ...claims, expiresAt: 1 }, SECRET);
    const v1 = verifyCartToken(expired, SECRET);
    assert.equal(v1.ok === false && v1.reason, "expired");
    const v2 = verifyCartToken(encodeCartToken(claims, SECRET), SECRET, { expectedStoreId: "S9" });
    assert.equal(v2.ok === false && v2.reason, "wrong_store");
  });
});

const promo = (over: Partial<Promotion>): Promotion => ({
  _id: "pr1",
  code: "P1",
  name: "Promo",
  kind: "percentage_off",
  storeIds: null,
  scope: {},
  benefit: {},
  stackable: false,
  priority: 10,
  validFrom: new Date(0),
  validTo: new Date(Date.now() + 86_400_000),
  usageCount: 0,
  isActive: true,
  createdAt: new Date(),
  updatedAt: new Date(),
  ...over,
});

describe("promotions", () => {
  const ctx = { now: new Date(), storeId: "S1" };

  test("buy 2 get 1 gives the cheapest unit free", () => {
    const out = evaluatePromotions(
      [
        { key: "a", productId: "a", categoryId: "biscuits", quantity: 2, unitPrice: paise(3000) },
        { key: "b", productId: "b", categoryId: "biscuits", quantity: 1, unitPrice: paise(1000) },
      ],
      [promo({ kind: "buy_x_get_y", scope: { categoryIds: ["biscuits"] }, benefit: { buyQuantity: 2, getQuantity: 1 } })],
      ctx,
    );
    assert.equal(out.lineDiscounts.get("b")?.discount, 1000);
    assert.equal(out.lineDiscounts.get("a"), undefined);
  });

  test("non-stackable promos do not double-dip", () => {
    const out = evaluatePromotions(
      [{ key: "a", productId: "a", categoryId: "c", quantity: 1, unitPrice: paise(10000) }],
      [
        promo({ _id: "x", code: "X", priority: 1, benefit: { percentOff: 10 } }),
        promo({ _id: "y", code: "Y", priority: 2, benefit: { percentOff: 20 } }),
      ],
      ctx,
    );
    assert.equal(out.lineDiscounts.get("a")?.discount, 1000);
  });

  test("threshold applies after item promos and nudges when close", () => {
    const lines = [{ key: "a", productId: "a", categoryId: "c", quantity: 1, unitPrice: paise(90000) }];
    const t = promo({ _id: "t", code: "T", kind: "threshold_discount", scope: { minBillValue: paise(100000) }, benefit: { flatOff: paise(10000) } });
    const out = evaluatePromotions(lines, [t], ctx);
    assert.equal(out.billDiscount, 0);
    assert.equal(out.nudges.length, 1);
    assert.equal(out.nudges[0]!.shortfall, 10000);
  });
});

describe("loyalty", () => {
  test("earn and tiers", () => {
    assert.equal(pointsEarned(paise(150000), "bronze"), 15);
    assert.equal(pointsEarned(paise(150000), "platinum"), 30);
    assert.equal(tierForLifetimeSpend(paise(60_000_00)), "gold");
  });

  test("redemption is capped at half the bill", () => {
    const r = maxRedeemable(100000, paise(10000));
    assert.equal(r.value, 5000);
    assert.equal(r.points, 200);
  });
});

describe("ids", () => {
  test("ULIDs sort by time and are monotonic within a ms", () => {
    const t = Date.now();
    const a = ulid(t);
    const b = ulid(t);
    assert.ok(a < b);
    assert.equal(ulidTimestamp(a)?.getTime(), t);
  });

  test("financial year resets in April", () => {
    assert.equal(financialYearCode(new Date(2026, 2, 31)), "2526");
    assert.equal(financialYearCode(new Date(2026, 3, 1)), "2627");
    assert.equal(formatBillNumber("BLR-01", 123, new Date(2026, 9, 10)), "BLR-01/2627/000123");
  });
});

describe("enrichment", () => {
  test("parses quantity strings including multipacks", () => {
    assert.deepEqual(parseQuantity("500 ml"), { value: 500, unit: "ml" });
    assert.deepEqual(parseQuantity("6 x 200ml"), { value: 1200, unit: "ml" });
    assert.deepEqual(parseQuantity("1 L"), { value: 1, unit: "litre" });
    assert.equal(parseQuantity("one bag"), null);
  });
});

describe("discount approval warnings", () => {
  test("a promotional discount above 30% does not warn; a manual one does", () => {
    const promoOnly = computeBill({ lines: [line({ unitPrice: paise(1000), mrp: paise(1000), quantity: 3, lineDiscount: paise(1000), manualDiscount: paise(0) })], isInterState: false });
    assert.equal(promoOnly.warnings.some((w) => w.code === "large_discount"), false);
    const manual = computeBill({ lines: [line({ unitPrice: paise(1000), mrp: paise(1000), quantity: 3, lineDiscount: paise(1000) })], isInterState: false });
    assert.equal(manual.warnings.some((w) => w.code === "large_discount"), true);
  });
});
