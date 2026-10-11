import { buyAgain, col, listPromotions, route, toCards, topProducts } from "@aisle/db";
import type { Product } from "@aisle/core";
import { shopContext } from "@/lib/ctx";

/** The home feed: offers, today's deals, what's popular, and (signed in) buy-again. */
export const GET = route(async (req) => {
  const { store, customer } = await shopContext(req, { needDevice: false });
  const products = await col<Product>("products");

  // Deals: products currently priced below MRP, biggest saving first.
  const dealRows = await (await col("v_current_prices"))
    .aggregate<{ productId: string; saving: number }>([
      { $match: { $or: [{ storeId: null }, { storeId: store._id }] } },
      { $project: { productId: 1, saving: { $subtract: ["$mrp", "$sellingPrice"] }, pct: { $divide: [{ $subtract: ["$mrp", "$sellingPrice"] }, "$mrp"] } } },
      { $match: { saving: { $gt: 0 } } },
      { $sort: { pct: -1 } },
      { $limit: 40 },
    ])
    .toArray();
  const dealProducts = await products.find({ _id: { $in: dealRows.map((d) => d.productId) }, isActive: true, archivedAt: null }).toArray();
  const deals = (await toCards(store._id, dealProducts)).filter((c) => c.stock.state !== "out_of_stock").sort((a, b) => b.discountPct - a.discountPct).slice(0, 12);

  const top = await topProducts(store._id, 14, 16);
  const popularProducts = await products.find({ _id: { $in: top.map((t) => t.productId) }, isActive: true, archivedAt: null }).toArray();
  const popularCards = new Map((await toCards(store._id, popularProducts)).map((c) => [c.id, c]));
  const popular = top.map((t) => popularCards.get(t.productId)).filter((c): c is NonNullable<typeof c> => Boolean(c && c.stock.state !== "out_of_stock")).slice(0, 12);

  const offers = (await listPromotions(store._id)).filter((o) => o.status === "live").map((o) => ({
    id: o._id, code: o.code, name: o.name, kind: o.kind, scope: o.scopeLabel, membersOnly: o.requiresLoyaltyTier ?? null,
    endsAt: o.validTo, minBillValue: o.scope.minBillValue ?? null,
  }));

  return {
    greetingName: customer?.name?.split(" ")[0] ?? null,
    offers,
    deals,
    popular,
    buyAgain: customer ? (await buyAgain(customer._id, store._id, 10)).filter((c) => c.stock.state !== "out_of_stock") : [],
    loyalty: customer ? { points: customer.loyaltyPoints, tier: customer.loyaltyTier } : null,
  };
});
