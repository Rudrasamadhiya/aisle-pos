/**
 * Inventory operations
 * ====================
 *
 * Every stock change goes through one of these functions, each a single
 * transaction that updates the `inventory` counter AND appends to the
 * `stock_ledger`. Nothing else writes `onHand`. That discipline is what lets
 * `reconcileStock()` prove the counter against the ledger at any time.
 */
import type { ClientSession } from "mongodb";
import {
  ZERO,
  add,
  formatGrnNumber,
  paise,
  ulid,
  type Batch,
  type GoodsReceipt,
  type Inventory,
  type Paise,
  type Product,
  type StockLedgerEntry,
  type Store,
} from "@aisle/core";
import { col, nextSequence, withTransaction } from "../client";
import { DomainError, conflict, invalid, notFound } from "../errors";
import { audit } from "./audit";

async function bumpInventory(
  session: ClientSession,
  storeId: string,
  productId: string,
  delta: number,
  extra: Partial<Inventory> = {},
): Promise<Inventory> {
  const inv = await col<Inventory>("inventory");
  const now = new Date();
  const filter = delta < 0 ? { storeId, productId, onHand: { $gte: -delta } } : { storeId, productId };
  const updated = await inv.findOneAndUpdate(
    filter,
    {
      $inc: { onHand: delta },
      $set: { updatedAt: now, ...extra },
      $setOnInsert: { _id: ulid(), reserved: 0, reorderLevel: 10, reorderQuantity: 48, safetyStock: 4, createdAt: now },
    },
    { session, upsert: delta > 0, returnDocument: "after" },
  );
  if (!updated) throw conflict("insufficient_stock", "Not enough stock on record for that change");
  return updated;
}

// ---------------------------------------------------------------------------
// Goods receipt (inward)
// ---------------------------------------------------------------------------

export interface GrnLineInput {
  productId: string;
  batchNumber: string;
  expiryDate?: string | Date | null;
  quantity: number;
  unitCost: number;
  mrp?: number;
}

export async function receiveGoods(input: {
  storeId: string;
  supplierId: string;
  receivedBy: string;
  invoiceNumber?: string;
  lines: GrnLineInput[];
}): Promise<GoodsReceipt> {
  if (input.lines.length === 0) throw invalid("Add at least one line to the receipt");

  return withTransaction(async (session) => {
    const opts = { session };
    const stores = await col<Store>("stores");
    const store = await stores.findOne({ _id: input.storeId }, opts);
    if (!store) throw notFound("Store");
    const suppliers = await col("suppliers");
    if (!(await suppliers.findOne({ _id: input.supplierId }, opts))) throw notFound("Supplier");

    const productsColl = await col<Product>("products");
    const products = new Map(
      (await productsColl.find({ _id: { $in: input.lines.map((l) => l.productId) } }, opts).toArray()).map((p) => [p._id, p]),
    );

    const now = new Date();
    const grnId = ulid();
    const seq = await nextSequence(`grn:${store._id}`, session);
    const grnNumber = formatGrnNumber(store.code, seq, now);

    const batchesColl = await col<Batch>("batches");
    const ledgerColl = await col<StockLedgerEntry>("stockLedger");
    const lines: GoodsReceipt["lines"] = [];

    for (const l of input.lines) {
      const product = products.get(l.productId);
      if (!product) throw notFound("Product", { productId: l.productId });
      if (!(l.quantity > 0)) throw invalid(`Quantity for ${product.name} must be above zero`);
      if (!Number.isInteger(l.unitCost) || l.unitCost < 0) throw invalid(`Unit cost for ${product.name} must be in whole paise`);
      const mrp = paise(l.mrp ?? product.mrp);
      if (l.unitCost > mrp) throw invalid(`Cost of ${product.name} is above its MRP — check the invoice`);

      const expiry = l.expiryDate ? new Date(l.expiryDate) : product.shelfLifeDays ? new Date(now.getTime() + product.shelfLifeDays * 86_400_000) : null;
      if (expiry && expiry < now) throw invalid(`${product.name} batch ${l.batchNumber} is already expired — do not accept it`);

      // Weighted average cost: the textbook perpetual-inventory valuation.
      const invColl = await col<Inventory>("inventory");
      const before = await invColl.findOne({ storeId: store._id, productId: product._id }, opts);
      const oldQty = before?.onHand ?? 0;
      const oldCost = before?.avgCostPrice ?? l.unitCost;
      const newAvg = paise(Math.round((oldQty * oldCost + l.quantity * l.unitCost) / (oldQty + l.quantity)));

      const inv = await bumpInventory(session, store._id, product._id, l.quantity, { lastReceivedAt: now, avgCostPrice: newAvg });

      const batchId = ulid();
      await batchesColl.updateOne(
        { storeId: store._id, productId: product._id, batchNumber: l.batchNumber },
        {
          $inc: { quantityReceived: l.quantity, quantityRemaining: l.quantity },
          $set: { status: "active", expiryDate: expiry, costPrice: paise(l.unitCost), mrp, supplierId: input.supplierId, grnId, updatedAt: now },
          $setOnInsert: { _id: batchId, receivedAt: now, createdAt: now },
        },
        { session, upsert: true },
      );
      const batch = await batchesColl.findOne({ storeId: store._id, productId: product._id, batchNumber: l.batchNumber }, opts);

      await ledgerColl.insertOne(
        {
          _id: ulid(),
          storeId: store._id,
          productId: product._id,
          batchId: batch?._id ?? batchId,
          type: "receipt",
          quantityDelta: l.quantity,
          balanceAfter: inv.onHand,
          unitCost: paise(l.unitCost),
          referenceType: "grn",
          referenceId: grnId,
          performedBy: input.receivedBy,
          occurredAt: now,
        },
        opts,
      );

      lines.push({
        productId: product._id,
        batchNumber: l.batchNumber,
        expiryDate: expiry,
        quantity: l.quantity,
        unitCost: paise(l.unitCost),
        mrp,
        lineTotal: paise(Math.round(l.quantity * l.unitCost)),
      });
    }

    const subtotal = add(...lines.map((l) => l.lineTotal), ZERO);
    const grn: GoodsReceipt = {
      _id: grnId,
      grnNumber,
      storeId: store._id,
      supplierId: input.supplierId,
      purchaseOrderId: null,
      ...(input.invoiceNumber ? { invoiceNumber: input.invoiceNumber } : {}),
      lines,
      subtotal,
      taxTotal: ZERO,
      total: subtotal,
      receivedBy: input.receivedBy,
      receivedAt: now,
      status: "posted",
      createdAt: now,
      updatedAt: now,
    };
    const grns = await col<GoodsReceipt>("goodsReceipts");
    await grns.insertOne(grn, opts);
    await audit({ storeId: store._id, actorId: input.receivedBy, actorRole: "stock_clerk", action: "stock.receive", entityType: "goods_receipt", entityId: grnId, after: { grnNumber, lines: lines.length, total: subtotal } }, session);
    return grn;
  });
}

// ---------------------------------------------------------------------------
// Adjustments and wastage
// ---------------------------------------------------------------------------

export async function adjustStock(input: {
  storeId: string;
  productId: string;
  /** The physically counted quantity. The delta is derived, never typed. */
  countedQuantity: number;
  reason: string;
  performedBy: string;
}): Promise<{ before: number; after: number; delta: number; valueImpact: Paise }> {
  if (!(input.countedQuantity >= 0)) throw invalid("Counted quantity cannot be negative");
  if (input.reason.trim().length < 3) throw invalid("Give a reason for the adjustment");

  return withTransaction(async (session) => {
    const invColl = await col<Inventory>("inventory");
    const current = await invColl.findOne({ storeId: input.storeId, productId: input.productId }, { session });
    const before = current?.onHand ?? 0;
    const delta = input.countedQuantity - before;
    if (delta === 0) return { before, after: before, delta: 0, valueImpact: ZERO };

    const inv = await bumpInventory(session, input.storeId, input.productId, delta, { lastCountedAt: new Date() });
    const ledgerColl = await col<StockLedgerEntry>("stockLedger");
    const adjId = ulid();
    await ledgerColl.insertOne(
      {
        _id: ulid(),
        storeId: input.storeId,
        productId: input.productId,
        batchId: null,
        type: "adjustment",
        quantityDelta: delta,
        balanceAfter: inv.onHand,
        ...(inv.avgCostPrice ? { unitCost: inv.avgCostPrice } : {}),
        referenceType: "adjustment",
        referenceId: adjId,
        reason: input.reason.slice(0, 200),
        performedBy: input.performedBy,
        occurredAt: new Date(),
      },
      { session },
    );
    const valueImpact = paise(Math.round(delta * (inv.avgCostPrice ?? 0)));
    await audit(
      { storeId: input.storeId, actorId: input.performedBy, actorRole: "manager", action: "stock.adjust", entityType: "inventory", entityId: inv._id, before: { onHand: before }, after: { onHand: inv.onHand, reason: input.reason, valueImpact } },
      session,
    );
    return { before, after: inv.onHand, delta, valueImpact };
  });
}

/** Write off expired / damaged stock from a specific batch. */
export async function recordWastage(input: { storeId: string; batchId: string; quantity: number; reason: "expired" | "damaged" | "spoiled" | "recalled"; performedBy: string }) {
  if (!(input.quantity > 0)) throw invalid("Quantity must be above zero");
  return withTransaction(async (session) => {
    const batchesColl = await col<Batch>("batches");
    const batch = await batchesColl.findOneAndUpdate(
      { _id: input.batchId, storeId: input.storeId, quantityRemaining: { $gte: input.quantity } },
      { $inc: { quantityRemaining: -input.quantity }, $set: { updatedAt: new Date() } },
      { session, returnDocument: "after" },
    );
    if (!batch) throw conflict("insufficient_stock", "That batch does not have that many units left");
    if (batch.quantityRemaining === 0) {
      await batchesColl.updateOne({ _id: batch._id }, { $set: { status: input.reason === "expired" ? "expired" : "depleted" } }, { session });
    }
    const inv = await bumpInventory(session, input.storeId, batch.productId, -input.quantity);
    const ledgerColl = await col<StockLedgerEntry>("stockLedger");
    await ledgerColl.insertOne(
      {
        _id: ulid(),
        storeId: input.storeId,
        productId: batch.productId,
        batchId: batch._id,
        type: "wastage",
        quantityDelta: -input.quantity,
        balanceAfter: inv.onHand,
        unitCost: batch.costPrice,
        referenceType: "wastage",
        referenceId: batch._id,
        reason: input.reason,
        performedBy: input.performedBy,
        occurredAt: new Date(),
      },
      { session },
    );
    const loss = paise(input.quantity * batch.costPrice);
    await audit({ storeId: input.storeId, actorId: input.performedBy, actorRole: "manager", action: "stock.wastage", entityType: "batch", entityId: batch._id, after: { quantity: input.quantity, reason: input.reason, loss } }, session);
    return { batch, loss };
  });
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

export async function stockList(storeId: string, opts: { status?: "out_of_stock" | "critical" | "low" | "healthy"; q?: string; limit?: number } = {}) {
  const view = await col("v_stock_status");
  const filter: Record<string, unknown> = { storeId };
  if (opts.status) filter.status = opts.status;
  if (opts.q) filter.name = { $regex: opts.q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" };
  return view.find(filter).sort({ available: 1, name: 1 }).limit(Math.min(opts.limit ?? 200, 1000)).toArray();
}

export async function expiringBatches(storeId: string, withinDays = 30) {
  const view = await col("v_expiring_batches");
  return view.find({ storeId, daysToExpiry: { $lte: withinDays } }).sort({ daysToExpiry: 1 }).limit(300).toArray();
}

/** Stock card: every movement for one product, newest first. */
export async function stockCard(storeId: string, productId: string, limit = 100) {
  const ledgerColl = await col<StockLedgerEntry>("stockLedger");
  return ledgerColl.find({ storeId, productId }).sort({ occurredAt: -1 }).limit(limit).toArray();
}

/**
 * Prove the cached counter against the ledger.
 *
 * Sums every ledger delta per product and compares it with `inventory.onHand`.
 * In a correct system the mismatch list is empty — and because every writer
 * goes through a transaction that touches both, it should stay empty. This is
 * the query to run in a viva when asked "how do you know stock is right?".
 */
export async function reconcileStock(storeId: string): Promise<Array<{ productId: string; name: string; onHand: number; ledgerSum: number; drift: number }>> {
  const ledgerColl = await col<StockLedgerEntry>("stockLedger");
  return ledgerColl
    .aggregate<{ productId: string; name: string; onHand: number; ledgerSum: number; drift: number }>([
      { $match: { storeId, type: { $nin: ["reservation", "release"] } } },
      { $group: { _id: "$productId", ledgerSum: { $sum: "$quantityDelta" } } },
      {
        $lookup: {
          from: "inventory",
          let: { pid: "$_id" },
          pipeline: [{ $match: { $expr: { $and: [{ $eq: ["$productId", "$$pid"] }, { $eq: ["$storeId", storeId] }] } } }],
          as: "inv",
        },
      },
      { $lookup: { from: "products", localField: "_id", foreignField: "_id", as: "p", pipeline: [{ $project: { name: 1 } }] } },
      {
        $project: {
          _id: 0,
          productId: "$_id",
          name: { $first: "$p.name" },
          onHand: { $ifNull: [{ $first: "$inv.onHand" }, 0] },
          ledgerSum: 1,
        },
      },
      { $addFields: { drift: { $subtract: ["$onHand", "$ledgerSum"] } } },
      { $match: { drift: { $ne: 0 } } },
    ])
    .toArray();
}

export { DomainError };
