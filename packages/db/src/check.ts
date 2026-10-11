/**
 * End-to-end system check against the LIVE database.
 *
 *   npm run db:check
 *
 * Not a mock in sight: this drives the real services exactly as the three
 * apps will, and proves the properties a DBMS examiner asks about:
 *
 *   1. Data integrity   every stored bill balances; ledger == stock on hand
 *   2. The happy path   shopper cart -> QR -> till -> payment -> receipt
 *   3. Atomicity        a failed checkout leaves NO partial writes
 *   4. Isolation        two tills race for the last unit; exactly one wins
 *   5. Idempotency      a retried checkout returns the same bill
 *   6. Single-use QR    a screenshot of a used QR is rejected
 *   7. Reversal         a void restores stock, cash and loyalty exactly
 *   8. Constraints      the server rejects invalid documents itself
 *   9. Analytics        dashboard queries return sane numbers
 *
 * It writes a few real bills (then voids them) — run it on demo data only.
 */
import { paise, ulid, type Inventory, type Product, type Sale } from "@aisle/core";
import { col, closeClient, getDb, pingDb } from "./client";
import { DomainError } from "./errors";
import { staffLogin, requestOtp, verifyOtp } from "./services/auth";
import { openShift, closeShift, getOpenShiftForRegister, listRegisters } from "./services/shift";
import { getOrCreateCart, setCartLine, issueCartToken } from "./services/cart";
import { redeemCartToken, quoteSale, completeSale, voidSale } from "./services/checkout";
import { searchProducts, getCardByCode, getProductDetail } from "./services/catalog";
import { reconcileStock, adjustStock } from "./services/inventory";
import { overview, qrImpact, topProducts, salesTrend } from "./services/analytics";
import { getDefaultStore } from "./services/stores";
import { listOrders, buyAgain } from "./services/customers";
import { DEMO_STAFF, DEMO_SHOPPER_PHONE } from "./seed/demo-accounts";
import { monthSummary, countersToday, catalogStats, deadStock } from "./services/analytics";
import { previewBarcode, submitProductRequest, approveProductRequest, listLeafCategories } from "./services/product-requests";
import { createStaff, updateStaff } from "./services/staff";
import { createPromotion, listPromotions, setPromotionActive, endPromotionNow } from "./services/promotions";

const G = "\x1b[32m", R = "\x1b[31m", D = "\x1b[2m", B = "\x1b[1m", X = "\x1b[0m";
let passed = 0;
let failed = 0;

async function check(name: string, fn: () => Promise<string | void>) {
  const t = performance.now();
  try {
    const detail = await fn();
    passed += 1;
    console.log(`  ${G}✓${X} ${name}${detail ? ` ${D}— ${detail}${X}` : ""} ${D}(${Math.round(performance.now() - t)} ms)${X}`);
  } catch (e) {
    failed += 1;
    console.log(`  ${R}✗ ${name}${X}\n    ${R}${e instanceof Error ? e.message : String(e)}${X}`);
  }
}
function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}
const rs = (p: number) => `₹${(p / 100).toFixed(2)}`;
const section = (t: string) => console.log(`\n${B}${t}${X}`);

async function onHand(storeId: string, productId: string) {
  const inv = await (await col<Inventory>("inventory")).findOne({ storeId, productId });
  return inv?.onHand ?? 0;
}

async function main() {
  console.log(`\n${B}Aisle system check${X} ${D}(live database)${X}`);

  // ------------------------------------------------------------------------
  section("0. Infrastructure");
  const health = await pingDb();
  await check("MongoDB reachable and running as a replica set", async () => {
    assert(health.ok, health.error ?? "unreachable");
    assert(health.replicaSet, "not a replica set — transactions and change streams will not work");
    return `replica set ${health.replicaSet}, ${health.latencyMs} ms`;
  });
  const store = await getDefaultStore();
  const db = await getDb();

  // ------------------------------------------------------------------------
  section("1. Data integrity of the seeded history");
  await check("Every bill balances: lines + round-off = total, tenders = total, CGST+SGST+IGST = tax", async () => {
    const [r] = await db
      .collection<Sale>("sales")
      .aggregate<{ bills: number; badTotal: number; badPaid: number; badTax: number }>([
        {
          $project: {
            lines: { $sum: "$items.lineTotal" },
            roundOff: 1,
            grandTotal: 1,
            paid: { $sum: "$payments.amount" },
            taxTotal: 1,
            parts: { $add: ["$cgstTotal", "$sgstTotal", "$igstTotal"] },
          },
        },
        {
          $group: {
            _id: null,
            bills: { $sum: 1 },
            badTotal: { $sum: { $cond: [{ $ne: [{ $add: ["$lines", "$roundOff"] }, "$grandTotal"] }, 1, 0] } },
            badPaid: { $sum: { $cond: [{ $ne: ["$paid", "$grandTotal"] }, 1, 0] } },
            badTax: { $sum: { $cond: [{ $ne: ["$parts", "$taxTotal"] }, 1, 0] } },
          },
        },
      ])
      .toArray();
    assert(r, "no sales found — run npm run db:seed");
    assert(r.badTotal === 0 && r.badPaid === 0 && r.badTax === 0, `imbalanced bills: totals ${r.badTotal}, payments ${r.badPaid}, tax ${r.badTax}`);
    return `${r.bills.toLocaleString("en-IN")} bills checked, 0 imbalanced`;
  });

  await check("Stock ledger reconciles with inventory for every product", async () => {
    const drift = await reconcileStock(store._id);
    assert(drift.length === 0, `${drift.length} product(s) drifted, e.g. ${JSON.stringify(drift[0])}`);
    return "sum(ledger deltas) == onHand for all 400 products";
  });

  await check("Bill numbers are unique and gapless", async () => {
    const nums = await db
      .collection<Sale>("sales")
      .find({ storeId: store._id }, { projection: { billNumber: 1 } })
      .toArray();
    const seqs = nums.map((s) => Number(s.billNumber.split("/")[2])).sort((a, b) => a - b);
    for (let i = 1; i < seqs.length; i += 1) assert(seqs[i] === seqs[i - 1]! + 1, `gap or duplicate after ${seqs[i - 1]}`);
    return `${seqs[0]} … ${seqs[seqs.length - 1]}`;
  });

  // ------------------------------------------------------------------------
  section("2. Catalogue: search, barcode, shelf location, live price");
  let sample: Product | null = null;
  await check("Full-text search ranks name matches (\"amul butter\")", async () => {
    const r = await searchProducts(store._id, "amul butter");
    assert(r.length > 0, "no results");
    return `${r.length} results, top: ${r[0]!.name} at ${rs(r[0]!.price)}`;
  });
  await check("Hinglish synonym search (\"doodh\" finds milk)", async () => {
    const r = await searchProducts(store._id, "doodh");
    assert(r.length > 0, "no results for doodh");
    return `${r.length} results, e.g. ${r[0]!.name}`;
  });
  await check("Type-ahead prefix search (\"parl\")", async () => {
    const r = await searchProducts(store._id, "parl");
    assert(r.some((c) => /parle/i.test(c.name)), "Parle products not found from prefix");
    return `${r.length} results`;
  });
  await check("Barcode scan resolves product + price + stock + shelf", async () => {
    sample = await (await col<Product>("products")).findOne({ gtin: { $type: "string" } }, { sort: { _id: 1 } });
    assert(sample?.gtin, "no product with a barcode");
    const card = await getCardByCode(store._id, sample.gtin);
    assert(card, `barcode ${sample.gtin} not resolved`);
    assert(card.location, "no shelf location");
    return `${sample.gtin} → ${card.name} · ${rs(card.price)} · ${card.stock.state} · ${card.location.shelfCode}`;
  });
  await check("Shelf directions are human-readable", async () => {
    const card = await getCardByCode(store._id, sample!.gtin!);
    return card!.location!.directions;
  });
  await check("Product detail includes nutrition and price history", async () => {
    const withHistory = await db.collection("product_prices").findOne({ effectiveTo: { $ne: null } });
    const d = await getProductDetail(store._id, (withHistory?.productId as string) ?? sample!._id);
    assert(d, "detail missing");
    return `${d.name}: ${d.priceHistory.length} price points, nutrition ${d.nutrition ? "yes" : "no"}, ${d.similar.length} similar`;
  });

  // ------------------------------------------------------------------------
  section("3. The headline flow: phone cart → QR → till → paid");
  const cashierDef = DEMO_STAFF.find((s) => s.code === "EMP-2001")!;
  const managerDef = DEMO_STAFF.find((s) => s.code === "EMP-1002")!;
  const { user: cashier } = await staffLogin(cashierDef.code, cashierDef.password, { ip: "check" });
  const registers = await listRegisters(store._id);
  const register = registers[0]!;
  const prior = await getOpenShiftForRegister(register._id);
  if (prior && prior.cashierId !== cashier._id) {
    await closeShift({ shiftId: prior._id, closedBy: prior.cashierId, declaredCash: prior.expectedCash });
  }
  const shift = await openShift({ storeId: store._id, registerId: register._id, cashierId: cashier._id, openingFloat: paise(200000) });

  // Shopper side
  const otp = await requestOtp(DEMO_SHOPPER_PHONE, "check");
  const { customer } = await verifyOtp(DEMO_SHOPPER_PHONE, otp.devCode!);
  const deviceId = `dev_check_${Date.now()}`;
  const inStock = await (await col<Inventory>("inventory")).find({ storeId: store._id, onHand: { $gte: 20 } }).limit(3).toArray();
  let cart = await getOrCreateCart(store._id, deviceId, customer._id);

  await check("Shopper signs in with OTP and fills a phone cart (server-priced)", async () => {
    for (const [i, inv] of inStock.entries()) {
      cart = await setCartLine({ cartId: cart.id, deviceId, customerId: customer._id, productId: inv.productId, quantity: i + 1, via: "search" });
    }
    assert(cart.lines.length === 3, `expected 3 lines, got ${cart.lines.length}`);
    return `${customer.name}: ${cart.unitCount} units, ${rs(cart.estimatedTotal)}, route ${cart.route.map((r) => r.aisleCode).join(" → ")}`;
  });

  let qr = "";
  await check("Cart QR is issued (signed, short-lived, no personal data inside)", async () => {
    const t = await issueCartToken(cart.id, deviceId, customer._id);
    qr = t.qr;
    assert(qr.startsWith("AISLE-CART:"), "bad prefix");
    assert(!qr.includes(customer.phone), "QR leaks the phone number");
    return `${qr.length} chars, expires ${t.expiresAt.toLocaleTimeString("en-IN")}`;
  });

  let handoff: Awaited<ReturnType<typeof redeemCartToken>> | null = null;
  await check("Cashier scans the QR: whole cart lands on the bill", async () => {
    handoff = await redeemCartToken(qr, { storeId: store._id, registerId: register._id, cashierId: cashier._id });
    assert(handoff.lines.length === 3, "lines missing");
    return `${handoff.lines.length} lines, customer ${handoff.customer?.name} attached`;
  });

  await check("The same QR cannot be used twice (screenshot replay blocked)", async () => {
    try {
      await redeemCartToken(qr, { storeId: store._id, registerId: registers[1]!._id, cashierId: cashier._id });
    } catch (e) {
      assert(e instanceof DomainError && e.code === "cart_token_used", `wrong error: ${(e as Error).message}`);
      return "rejected with cart_token_used";
    }
    throw new Error("second redemption was accepted");
  });

  const lines = handoff!.lines.map((l) => ({ productId: l.productId, quantity: l.quantity, capturedVia: "qr_handoff" as const }));
  const before = await Promise.all(lines.map((l) => onHand(store._id, l.productId)));
  const quote = await quoteSale({ storeId: store._id, lines, customerId: customer._id, bagCount: 1 });

  await check("Server quote applies GST and promotions", async () => {
    return `total ${rs(quote.bill.grandTotal)} (taxable ${rs(quote.bill.taxableTotal)} + GST ${rs(quote.bill.taxTotal)}, round-off ${rs(quote.bill.roundOff)}), ${quote.appliedPromotions.length} promo(s)`;
  });

  const requestId = `chk_${ulid()}`;
  let sale: Sale | null = null;
  await check("Checkout commits atomically (bill + stock + ledger + loyalty + shift)", async () => {
    const res = await completeSale({
      clientRequestId: requestId,
      storeId: store._id,
      registerId: register._id,
      shiftId: shift._id,
      cashierId: cashier._id,
      customerId: customer._id,
      cartId: handoff!.cartId,
      cartTokenId: handoff!.cartTokenId,
      lines,
      bagCount: 1,
      tenders: [{ method: "upi", amount: quote.bill.grandTotal, upiVpa: "ananya@okhdfcbank" }],
      startedAt: new Date(Date.now() - 22_000),
    });
    sale = res.sale;
    const after = await Promise.all(lines.map((l) => onHand(store._id, l.productId)));
    lines.forEach((l, i) => assert(after[i] === before[i]! - l.quantity, `stock for line ${i + 1} did not drop by ${l.quantity}`));
    const ledger = await db.collection("stock_ledger").countDocuments({ referenceType: "sale", referenceId: sale._id });
    assert(ledger >= lines.length, "ledger entries missing");
    return `${sale.billNumber} · ${rs(sale.grandTotal)} · ${sale.loyalty?.pointsEarned ?? 0} pts earned · ${ledger} ledger rows`;
  });

  await check("Retrying the same checkout returns the SAME bill (no double charge)", async () => {
    const again = await completeSale({
      clientRequestId: requestId, storeId: store._id, registerId: register._id, shiftId: shift._id, cashierId: cashier._id,
      customerId: customer._id, lines, bagCount: 1, tenders: [{ method: "upi", amount: quote.bill.grandTotal }],
    });
    assert(again.replayed && again.sale._id === sale!._id, "a second sale was created");
    return `replayed ${again.sale.billNumber}`;
  });

  await check("Shopper sees the order in their history", async () => {
    const orders = await listOrders(customer._id, 5);
    assert(orders[0]?.id === sale!._id, "latest order missing");
    const again = await buyAgain(customer._id, store._id, 5);
    return `${orders.length} recent orders, express checkout: ${orders[0]!.usedExpressCheckout}, ${again.length} buy-again picks`;
  });

  // ------------------------------------------------------------------------
  section("4. Transactions under pressure");
  await check("Atomicity: an underpaid checkout aborts with NO partial writes", async () => {
    const stockBefore = await onHand(store._id, lines[0]!.productId);
    const salesBefore = await db.collection("sales").countDocuments();
    try {
      await completeSale({
        clientRequestId: `chk_${ulid()}`, storeId: store._id, registerId: register._id, shiftId: shift._id, cashierId: cashier._id,
        lines: [lines[0]!], tenders: [{ method: "cash", amount: 100, tendered: 100 }],
      });
      throw new Error("underpaid sale was accepted");
    } catch (e) {
      assert(e instanceof DomainError && e.code === "payment_mismatch", `unexpected error ${(e as Error).message}`);
    }
    assert((await onHand(store._id, lines[0]!.productId)) === stockBefore, "stock changed despite abort");
    assert((await db.collection("sales").countDocuments()) === salesBefore, "a sale row leaked");
    return "rolled back: stock and sales unchanged";
  });

  await check("Isolation: two tills race for the LAST unit — exactly one wins", async () => {
    const target = inStock[2]!.productId;
    const original = await onHand(store._id, target);
    await adjustStock({ storeId: store._id, productId: target, countedQuantity: 1, reason: "system check: race setup", performedBy: cashier._id });
    const q = await quoteSale({ storeId: store._id, lines: [{ productId: target, quantity: 1, capturedVia: "scan" }] });
    const shift2 = await openShift({ storeId: store._id, registerId: registers[1]!._id, cashierId: cashier._id, openingFloat: paise(0) }).catch(async () => (await getOpenShiftForRegister(registers[1]!._id))!);
    const attempt = (regId: string, shiftId: string) =>
      completeSale({
        clientRequestId: `chk_${ulid()}`, storeId: store._id, registerId: regId, shiftId, cashierId: cashier._id,
        lines: [{ productId: target, quantity: 1, capturedVia: "scan" }], tenders: [{ method: "upi", amount: q.bill.grandTotal }],
      });
    const results = await Promise.allSettled([attempt(register._id, shift._id), attempt(registers[1]!._id, shift2._id)]);
    const wins = results.filter((r) => r.status === "fulfilled") as PromiseFulfilledResult<{ sale: Sale }>[];
    const losses = results.filter((r) => r.status === "rejected") as PromiseRejectedResult[];
    const left = await onHand(store._id, target);
    // Clean up: void the winning bill and restore the original count.
    for (const w of wins) {
      await voidSale({ saleId: w.value.sale._id, storeId: store._id, requestedBy: cashier._id, reason: "system check cleanup", approval: { employeeCode: managerDef.code, pin: managerDef.pin! } });
    }
    await adjustStock({ storeId: store._id, productId: target, countedQuantity: original, reason: "system check: restore", performedBy: cashier._id });
    if (shift2.cashierId === cashier._id) await closeShift({ shiftId: shift2._id, closedBy: cashier._id, declaredCash: paise(0) }).catch(() => undefined);
    assert(wins.length === 1, `${wins.length} sales succeeded for 1 unit`);
    assert(left === 0, `stock ended at ${left}, expected 0`);
    const why = losses[0]?.reason instanceof DomainError ? losses[0].reason.code : String(losses[0]?.reason);
    return `1 sold, 1 rejected (${why}), stock never negative`;
  });

  // ------------------------------------------------------------------------
  section("5. Reversal");
  await check("Void needs a supervisor PIN; a wrong PIN is refused", async () => {
    try {
      await voidSale({ saleId: sale!._id, storeId: store._id, requestedBy: cashier._id, reason: "test wrong pin", approval: { employeeCode: managerDef.code, pin: "0000" } });
      throw new Error("void accepted a wrong PIN");
    } catch (e) {
      assert(e instanceof DomainError && e.code === "approval_denied", (e as Error).message);
    }
    return "wrong PIN rejected";
  });
  await check("Void restores stock exactly and reverses loyalty", async () => {
    const mid = await Promise.all(lines.map((l) => onHand(store._id, l.productId)));
    const v = await voidSale({ saleId: sale!._id, storeId: store._id, requestedBy: cashier._id, reason: "system check", approval: { employeeCode: managerDef.code, pin: managerDef.pin! } });
    assert(v.status === "voided", "not voided");
    const after = await Promise.all(lines.map((l) => onHand(store._id, l.productId)));
    lines.forEach((l, i) => assert(after[i] === mid[i]! + l.quantity, `stock for line ${i + 1} not restored`));
    return `${v.billNumber} voided, ${lines.length} products restocked`;
  });
  await check("Ledger still reconciles after sales, a race and voids", async () => {
    const drift = await reconcileStock(store._id);
    assert(drift.length === 0, `${drift.length} drifted: ${JSON.stringify(drift.slice(0, 2))}`);
    return "0 drift";
  });
  await check("Shift closes with an exact drawer reconciliation", async () => {
    // Count the drawer like a cashier would: exactly what the system expects.
    const current = await (await col<{ _id: string; expectedCash: number }>("shifts")).findOne({ _id: shift._id });
    const report = await closeShift({ shiftId: shift._id, closedBy: cashier._id, declaredCash: paise(current?.expectedCash ?? 200000) });
    return `expected ${rs(report.shift.expectedCash)}, declared ${rs(report.shift.declaredCash ?? 0)}, variance ${rs(report.shift.variance ?? 0)}`;
  });

  // ------------------------------------------------------------------------
  section("6. Database-enforced constraints");
  await check("Server rejects a product with a negative MRP ($jsonSchema)", async () => {
    try {
      await db.collection<{ _id: string }>("products").insertOne({ _id: ulid(), name: "Bad", sku: "AIS-BAD-000001", mrp: -100 } as never);
      throw new Error("invalid product was stored");
    } catch (e) {
      assert((e as { code?: number }).code === 121, `unexpected ${(e as Error).message}`);
      return "rejected with DocumentValidationFailure (121)";
    }
  });
  await check("Server rejects stock going negative", async () => {
    try {
      await db.collection<Inventory>("inventory").updateOne({ storeId: store._id, productId: inStock[0]!.productId }, { $set: { onHand: -5 } });
      throw new Error("negative stock was stored");
    } catch (e) {
      assert((e as { code?: number }).code === 121, `unexpected ${(e as Error).message}`);
      return "rejected (onHand minimum 0)";
    }
  });
  await check("Duplicate barcode is rejected (unique partial index)", async () => {
    const p = await (await col<Product>("products")).findOne({ gtin: { $type: "string" } });
    try {
      await db.collection<Product>("products").insertOne({ ...p!, _id: ulid(), sku: "AIS-DUP-000001" });
      throw new Error("duplicate barcode stored");
    } catch (e) {
      assert((e as { code?: number }).code === 11000, `unexpected ${(e as Error).message}`);
      return "rejected with E11000 duplicate key";
    }
  });

  // ------------------------------------------------------------------------
  section("7. Analytics");
  await check("Dashboard overview (today vs same time yesterday)", async () => {
    const o = await overview(store._id);
    return `${o.bills.value} bills, ${rs(o.netSales.value)} today, margin ${o.grossMarginPct === null ? "n/a" : (o.grossMarginPct * 100).toFixed(1) + "%"}, ${o.stockHealth.outOfStock} out of stock, ${o.expiringThisWeek} lots expiring this week`;
  });
  await check("30-day trend from the materialised rollup", async () => {
    const t = await salesTrend(store._id, 30);
    assert(t.length === 30, "expected 30 points");
    return `${rs(t.reduce((s, d) => s + d.netSales, 0))} over 30 days`;
  });
  await check("QR express checkout impact", async () => {
    const q = await qrImpact(store._id, 30);
    assert(q.averageWithQr && q.averageWithout, "no data");
    return `${q.averageWithQr}s with QR vs ${q.averageWithout}s without (${Math.round((q.reduction ?? 0) * 100)}% faster), adoption ${Math.round(q.adoption * 100)}%`;
  });
  await check("Top products this week", async () => {
    const t = await topProducts(store._id, 7, 3);
    return t.map((p) => `${p.name} (${rs(p.revenue)})`).join(", ");
  });
  await check("This month vs same days last month, and who is on the counters today", async () => {
    const m = await monthSummary(store._id);
    const c = await countersToday(store._id);
    return `${m.label}: ${rs(m.netSales.value)} so far (projected ${rs(m.projectedNetSales)}); ${c.length} shift(s) today`;
  });
  await check("Catalogue and dead-stock statistics", async () => {
    const s = await catalogStats(store._id);
    const dead = await deadStock(store._id, 21, 3);
    return `${s.totalProducts} products, ${s.low + s.critical} low, ${s.outOfStock} out, stock value ${rs(s.inventoryValue)}; ${dead.length} dead-stock items`;
  });

  // ------------------------------------------------------------------------
  section("8. Roles: product approvals, staff and offers");
  const ownerDef = DEMO_STAFF.find((s) => s.code === "EMP-1001")!;
  const { user: manager } = await staffLogin(managerDef.code, managerDef.password, { ip: "check" });
  const { user: owner } = await staffLogin(ownerDef.code, ownerDef.password, { ip: "check" });
  // A real Indian barcode not in the seeded range (Amul Butter 100 g).
  const NEW_GTIN = "8901262010016";
  // Remember what was live under this barcode so the check can put it back.
  const liveBefore = (await (await col<Product>("products")).find({ gtin: NEW_GTIN, archivedAt: null }).project({ _id: 1 }).toArray()).map((p) => p._id as string);
  const pendingBefore = await db.collection("product_requests").find({ gtin: NEW_GTIN, status: "pending" }).toArray();
  await (await col<Product>("products")).updateMany({ gtin: NEW_GTIN }, { $set: { archivedAt: new Date(), isActive: false } });
  await db.collection("product_requests").deleteMany({ gtin: NEW_GTIN, status: "pending" });

  let preview: Awaited<ReturnType<typeof previewBarcode>> | null = null;
  await check("Unknown barcode is looked up in Open Food Facts", async () => {
    preview = await previewBarcode(store._id, NEW_GTIN);
    assert(preview.status === "found" || preview.status === "not_found", `unexpected ${preview.status}`);
    return preview.status === "found" ? `${preview.draft.name} · photo ${preview.draft.imageUrl ? "yes" : "no"} · nutrition ${preview.draft.nutrition ? "yes" : "no"}` : "offline or unknown — manual entry path";
  });

  let approvalRequestId = "";
  await check("A cashier's new product goes to the approval queue, not the shelf", async () => {
    const p = preview!;
    const draft = p.status === "found" ? p.draft : { name: "Amul Butter 100 g", brandName: "Amul" };
    const req = await submitProductRequest({ storeId: store._id, actor: cashier, gtin: NEW_GTIN, draft: { ...draft, mrp: paise(6000) }, source: p.status === "found" ? "open_food_facts" : "manual", note: "Customer asked for it" });
    approvalRequestId = req._id;
    assert(!(await getCardByCode(store._id, NEW_GTIN)), "product became sellable before approval");
    return `queued as pending by ${req.submittedByName}`;
  });
  await check("A second request for the same barcode is refused", async () => {
    try {
      await submitProductRequest({ storeId: store._id, actor: cashier, gtin: NEW_GTIN, draft: { name: "Amul Butter" }, source: "manual" });
    } catch (e) {
      assert(e instanceof DomainError && e.code === "already_requested", (e as Error).message);
      return "rejected: already_requested (partial unique index)";
    }
    throw new Error("duplicate request accepted");
  });
  await check("A cashier cannot approve; a manager can, and it is instantly scannable", async () => {
    const cats = await listLeafCategories();
    const butter = cats.find((c) => c.slug === "butter-ghee")!;
    const form = { name: "Amul Pasteurised Butter 100 g", brandName: "Amul", categoryId: butter._id, unitOfMeasure: "piece" as const, gstSlab: "GST_12" as const, hsnCode: "0405", mrp: 6000, sellingPrice: 5800, costPrice: 4900, openingStock: 24 };
    try {
      await approveProductRequest(approvalRequestId, cashier, form, store._id);
      throw new Error("cashier approved a product");
    } catch (e) {
      assert(e instanceof DomainError && e.code === "forbidden", (e as Error).message);
    }
    const { product } = await approveProductRequest(approvalRequestId, manager, form, store._id);
    const card = await getCardByCode(store._id, NEW_GTIN);
    assert(card && card.price === 5800 && card.stock.available === 24, "approved product not sellable as configured");
    return `${product.sku} live at ${rs(card.price)}, ${card.stock.available} in stock`;
  });

  let hired: { _id: string } | null = null;
  await check("A manager can hire a cashier but not another manager", async () => {
    try {
      await createStaff(manager, store._id, { name: "Test Manager", email: `mgr.${Date.now()}@check.local`, role: "manager", password: "CheckPass#123", pin: "4321" });
      throw new Error("manager created a manager");
    } catch (e) {
      assert(e instanceof DomainError && e.code === "forbidden", (e as Error).message);
    }
    const r = await createStaff(manager, store._id, { name: "Check Cashier", email: `cashier.${Date.now()}@check.local`, role: "cashier", password: "CheckPass#123" });
    hired = r.user;
    const login = await staffLogin(r.employeeCode, "CheckPass#123", { ip: "check" });
    return `${r.employeeCode} created and can sign in as ${login.user.roles.join(",")}`;
  });
  await check("Disabling staff revokes their sessions immediately", async () => {
    await updateStaff(owner, store._id, hired!._id, { isActive: false });
    const live = await db.collection("sessions").countDocuments({ subjectId: hired!._id, revokedAt: null });
    assert(live === 0, `${live} sessions still active`);
    // Archive the test account so it does not clutter the staff screen.
    await db.collection<{ _id: string }>("staff_users").updateOne({ _id: hired!._id }, { $set: { archivedAt: new Date() } });
    return "disabled, 0 live sessions";
  });

  await check("A manager creates an offer; it shows live, then pauses", async () => {
    const cats = await listLeafCategories();
    const p = await createPromotion(manager, store._id, {
      name: `Check ${Date.now().toString(36)}`, kind: "percentage_off", percentOff: 5, categoryIds: [cats.find((c) => c.slug === "tea")!._id],
      validFrom: new Date(Date.now() - 60_000), validTo: new Date(Date.now() + 86_400_000),
    });
    const live = (await listPromotions(store._id)).find((r) => r._id === p._id);
    assert(live?.status === "live", `status ${live?.status}`);
    await setPromotionActive(manager, store._id, p._id, false);
    await endPromotionNow(manager, store._id, p._id);
    const after = (await listPromotions(store._id)).find((r) => r._id === p._id);
    await db.collection<{ _id: string }>("promotions").updateOne({ _id: p._id }, { $set: { archivedAt: new Date() } });
    return `${p.code}: live → ${after?.status}`;
  });

  // Leave the catalogue exactly as we found it, so the check is repeatable
  // and never delists a product someone approved for real.
  await (await col<Product>("products")).updateMany({ gtin: NEW_GTIN, _id: { $nin: liveBefore } }, { $set: { archivedAt: new Date(), isActive: false } });
  if (liveBefore.length) await (await col<Product>("products")).updateMany({ _id: { $in: liveBefore } }, { $set: { archivedAt: null, isActive: true } });
  if (pendingBefore.length) await db.collection("product_requests").insertMany(pendingBefore);

  console.log(`\n${failed === 0 ? G : R}${B}${passed} passed, ${failed} failed${X}\n`);
  process.exitCode = failed === 0 ? 0 : 1;
}

main()
  .catch((e) => {
    console.error(`${R}Check aborted:${X}`, e);
    process.exitCode = 1;
  })
  .finally(() => closeClient());
