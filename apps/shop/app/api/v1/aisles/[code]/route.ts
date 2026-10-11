import { aisleContents, notFound, route } from "@aisle/db";
import { shopContext } from "@/lib/ctx";

/** Everything on one aisle, shelf by shelf, in walking order. */
export const GET = route(async (req, ctx: { params: Promise<{ code: string }> }) => {
  const { store } = await shopContext(req, { needDevice: false });
  const { code } = await ctx.params;
  const res = await aisleContents(store._id, code);
  if (!res) throw notFound("Aisle");
  return res;
});
