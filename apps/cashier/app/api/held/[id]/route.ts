import { col, resumeHeldBill, route, toCards } from "@aisle/db";
import type { Customer, Product } from "@aisle/core";
import { tillContext } from "@/lib/server";

/** Take a parked bill off the shelf (atomic) and return it with fresh product cards. */
export const POST = route(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const { store } = await tillContext(req, { needShift: true });
  const { id } = await ctx.params;
  const held = await resumeHeldBill(id, store._id);
  const products = await (await col<Product>("products")).find({ _id: { $in: held.lines.map((l) => l.productId) } }).toArray();
  const cards = await toCards(store._id, products);
  const customer = held.customerId
    ? await (await col<Customer>("customers")).findOne({ _id: held.customerId }, { projection: { name: 1, phone: 1, loyaltyTier: 1, loyaltyPoints: 1 } })
    : null;
  return { held, cards, customer };
});
