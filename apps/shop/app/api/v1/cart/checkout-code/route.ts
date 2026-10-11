import { getOrCreateCart, issueCartToken, quoteSale, route } from "@aisle/db";
import { shopContext } from "@/lib/ctx";

/** The express-checkout QR the shopper shows at the till. Short-lived and single-use. */
export const POST = route(async (req) => {
  const { store, customer, deviceId } = await shopContext(req);
  const customerId = customer?._id ?? null;
  const cart = await getOrCreateCart(store._id, deviceId, customerId);
  const token = await issueCartToken(cart.id, deviceId, customerId);

  // Show what the till will actually charge (offers applied), not the shelf-price estimate.
  let total = token.total;
  const lines = cart.lines.filter((l) => l.card && l.card.stock.state !== "out_of_stock").map((l) => ({ productId: l.productId, quantity: l.quantity, capturedVia: "qr_handoff" as const }));
  if (lines.length > 0) {
    try {
      total = (await quoteSale({ storeId: store._id, lines, customerId })).bill.grandTotal;
    } catch {
      /* fall back to the estimate */
    }
  }
  return { ...token, total, cartId: cart.id, ttlSeconds: Number(process.env.CART_TOKEN_TTL_SECONDS ?? 300) };
});
