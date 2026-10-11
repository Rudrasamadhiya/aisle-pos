/**
 * Shopper-facing account data: past orders, "buy again", loyalty.
 */
import { tierProgress, type Customer, type LoyaltyLedgerEntry, type Paise, type Product, type Sale } from "@aisle/core";
import { col } from "../client";
import { notFound } from "../errors";
import { toCards, type ProductCard } from "./catalog";

export interface OrderSummary {
  id: string;
  billNumber: string;
  completedAt: Date | null;
  storeName: string;
  itemCount: number;
  grandTotal: Paise;
  savings: Paise;
  status: Sale["status"];
  pointsEarned: number;
  thumbnails: string[];
  usedExpressCheckout: boolean;
}

export async function listOrders(customerId: string, limit = 30): Promise<OrderSummary[]> {
  const sales = await col<Sale>("sales");
  const rows = await sales
    .aggregate<Sale & { store: { name: string }[]; thumbs: string[] }>([
      { $match: { customerId, status: { $in: ["completed", "partially_refunded", "refunded"] } } },
      { $sort: { completedAt: -1 } },
      { $limit: Math.min(limit, 100) },
      { $lookup: { from: "stores", localField: "storeId", foreignField: "_id", as: "store", pipeline: [{ $project: { name: 1 } }] } },
      // First four product images, for the order card's thumbnail stack.
      {
        $lookup: {
          from: "products",
          let: { ids: { $slice: ["$items.productId", 4] } },
          pipeline: [{ $match: { $expr: { $in: ["$_id", "$$ids"] } } }, { $project: { url: { $first: "$images.url" } } }],
          as: "thumbDocs",
        },
      },
      { $addFields: { thumbs: "$thumbDocs.url" } },
    ])
    .toArray();

  return rows.map((s) => ({
    id: s._id,
    billNumber: s.billNumber,
    completedAt: s.completedAt ?? null,
    storeName: s.store[0]?.name ?? "",
    itemCount: s.items.filter((i) => !i.productId.startsWith("__")).length,
    grandTotal: s.grandTotal,
    savings: s.items.reduce((sum, i) => sum + Math.max(0, i.mrp * i.quantity - i.lineTotal), 0) as Paise,
    status: s.status,
    pointsEarned: s.loyalty?.pointsEarned ?? 0,
    thumbnails: (s.thumbs ?? []).filter(Boolean),
    usedExpressCheckout: Boolean(s.qrHandoff),
  }));
}

export async function getOrder(customerId: string, saleId: string) {
  const sales = await col<Sale>("sales");
  const sale = await sales.findOne({ _id: saleId, customerId });
  if (!sale) throw notFound("Order");
  const products = await col<Product>("products");
  const ids = sale.items.map((i) => i.productId).filter((id) => !id.startsWith("__"));
  const imgs = await products.find({ _id: { $in: ids } }, { projection: { images: { $slice: 1 } } }).toArray();
  const imgById = new Map(imgs.map((p) => [p._id, p.images[0]?.url ?? null]));
  const stores = await col("stores");
  const store = await stores.findOne({ _id: sale.storeId }, { projection: { name: 1, address: 1, gstin: 1, phone: 1 } });
  return { sale, store, images: Object.fromEntries(imgById) };
}

/**
 * "Buy again": products this shopper buys repeatedly, ranked by how often and
 * how recently. Frequency x recency is a simple, explainable ranking — no
 * black-box recommender — and it is exactly the weekly-staples list a grocery
 * shopper wants on the home screen.
 */
export async function buyAgain(customerId: string, storeId: string, limit = 12): Promise<Array<ProductCard & { timesBought: number; lastBought: Date }>> {
  const sales = await col<Sale>("sales");
  const since = new Date(Date.now() - 180 * 86_400_000);
  const ranked = await sales
    .aggregate<{ _id: string; timesBought: number; lastBought: Date; score: number }>([
      { $match: { customerId, status: "completed", completedAt: { $gte: since } } },
      { $unwind: "$items" },
      { $match: { "items.voided": false, "items.productId": { $not: /^__/ } } },
      {
        $group: {
          _id: "$items.productId",
          timesBought: { $sum: 1 },
          lastBought: { $max: "$completedAt" },
        },
      },
      {
        $addFields: {
          // Each purchase counts; recency decays with a ~30-day half-life.
          score: {
            $multiply: [
              "$timesBought",
              { $exp: { $multiply: [-0.023, { $dateDiff: { startDate: "$lastBought", endDate: "$$NOW", unit: "day" } }] } },
            ],
          },
        },
      },
      { $sort: { score: -1 } },
      { $limit: limit },
    ])
    .toArray();

  const products = await col<Product>("products");
  const rows = await products.find({ _id: { $in: ranked.map((r) => r._id) }, isActive: true, archivedAt: null }).toArray();
  const cards = new Map((await toCards(storeId, rows)).map((c) => [c.id, c]));
  return ranked.flatMap((r) => {
    const card = cards.get(r._id);
    return card ? [{ ...card, timesBought: r.timesBought, lastBought: r.lastBought }] : [];
  });
}

export async function getProfile(customerId: string) {
  const customers = await col<Customer>("customers");
  const c = await customers.findOne({ _id: customerId }, { projection: { otpHash: 0, otpExpiresAt: 0, otpAttempts: 0 } });
  if (!c) throw notFound("Customer");
  const ledger = await col<LoyaltyLedgerEntry>("loyaltyLedger");
  const recentPoints = await ledger.find({ customerId }).sort({ occurredAt: -1 }).limit(20).toArray();
  return { customer: c, tier: tierProgress(c.lifetimeSpend), recentPoints };
}

export async function updateProfile(customerId: string, patch: { name?: string; email?: string | null; consent?: { marketing?: boolean; personalisation?: boolean }; dietaryMark?: Product["dietaryMark"] | null }) {
  const customers = await col<Customer>("customers");
  const $set: Record<string, unknown> = { updatedAt: new Date() };
  if (patch.name !== undefined) $set.name = patch.name.trim().slice(0, 120);
  if (patch.email) $set.email = patch.email.trim().toLowerCase();
  if (patch.consent) {
    if (patch.consent.marketing !== undefined) $set["consent.marketing"] = patch.consent.marketing;
    if (patch.consent.personalisation !== undefined) $set["consent.personalisation"] = patch.consent.personalisation;
    $set["consent.updatedAt"] = new Date();
  }
  if (patch.dietaryMark !== undefined) $set["preferences.dietaryMark"] = patch.dietaryMark;
  const $unset: Record<string, ""> = {};
  if (patch.email === null) $unset.email = "";
  await customers.updateOne({ _id: customerId }, { $set, ...(Object.keys($unset).length ? { $unset } : {}) });
  return getProfile(customerId);
}
