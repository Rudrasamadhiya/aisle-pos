import { getProductDetail, notFound, route } from "@aisle/db";
import { shopContext } from "@/lib/ctx";

export const GET = route(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const { store } = await shopContext(req, { needDevice: false });
  const { id } = await ctx.params;
  const product = await getProductDetail(store._id, id);
  if (!product) throw notFound("Product");
  return { product };
});
