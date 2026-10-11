import { clearCart, getOrCreateCart, parseBody, quoteSale, route, setCartLine } from "@aisle/db";
import { z } from "zod";
import { shopContext } from "@/lib/ctx";

/**
 * The cart plus a SERVER QUOTE: the same promotion engine the till uses,
 * so "Buy 2 get 1" and "add ₹120 more for ₹100 off" show on the phone
 * exactly as they will be applied at the counter.
 */
async function withQuote(storeId: string, customerId: string | null, cart: Awaited<ReturnType<typeof getOrCreateCart>>) {
  const lines = cart.lines.filter((l) => l.card && l.card.stock.state !== "out_of_stock").map((l) => ({ productId: l.productId, quantity: l.quantity, capturedVia: "qr_handoff" as const }));
  if (lines.length === 0) return { cart, quote: null };
  try {
    const q = await quoteSale({ storeId, lines, customerId });
    return {
      cart,
      quote: {
        total: q.bill.grandTotal,
        tax: q.bill.taxTotal,
        discounts: q.bill.discountTotal,
        savings: q.bill.totalSavings,
        promotions: q.appliedPromotions,
        nudges: q.nudges,
        warnings: q.bill.warnings.map((w) => w.message),
        lineDiscounts: Object.fromEntries(q.bill.lines.map((l) => [l.productId, l.discount])),
      },
    };
  } catch {
    return { cart, quote: null };
  }
}

export const GET = route(async (req) => {
  const { store, customer, deviceId } = await shopContext(req);
  const cart = await getOrCreateCart(store._id, deviceId, customer?._id ?? null);
  return withQuote(store._id, customer?._id ?? null, cart);
});

const Line = z.object({ productId: z.string().min(1), quantity: z.number().min(0).max(99), via: z.enum(["search", "scan", "reorder", "recommendation", "manual"]).optional() });

export const PUT = route(async (req) => {
  const { store, customer, deviceId } = await shopContext(req);
  const b = await parseBody(req, Line);
  const current = await getOrCreateCart(store._id, deviceId, customer?._id ?? null);
  const cart = await setCartLine({ cartId: current.id, deviceId, customerId: customer?._id ?? null, productId: b.productId, quantity: b.quantity, via: b.via ?? "manual" });
  return withQuote(store._id, customer?._id ?? null, cart);
});

export const DELETE = route(async (req) => {
  const { store, customer, deviceId } = await shopContext(req);
  const current = await getOrCreateCart(store._id, deviceId, customer?._id ?? null);
  return { cart: await clearCart(current.id, deviceId, customer?._id ?? null), quote: null };
});
