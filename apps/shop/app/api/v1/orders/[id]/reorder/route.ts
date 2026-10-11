import { getDefaultStore, getOrCreateCart, reorderIntoCart, requireCustomer, route } from "@aisle/db";
import { shopContext } from "@/lib/ctx";

/** "Buy again": put every item from a past order back in the cart. */
export const POST = route(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const c = await requireCustomer(req);
  const { deviceId } = await shopContext(req);
  const { id } = await ctx.params;
  const store = await getDefaultStore();
  const cart = await getOrCreateCart(store._id, deviceId, c._id);
  return { cart: await reorderIntoCart({ cartId: cart.id, deviceId, customerId: c._id, saleId: id }) };
});
