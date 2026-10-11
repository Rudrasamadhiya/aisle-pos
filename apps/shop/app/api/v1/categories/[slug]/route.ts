import { browseCategory, notFound, route } from "@aisle/db";
import { shopContext } from "@/lib/ctx";

export const GET = route(async (req, ctx: { params: Promise<{ slug: string }> }) => {
  const { store } = await shopContext(req, { needDevice: false });
  const { slug } = await ctx.params;
  const res = await browseCategory(store._id, slug, 120);
  if (!res) throw notFound("Category");
  return { category: { id: res.category._id, name: res.category.name, slug: res.category.slug }, products: res.products };
});
