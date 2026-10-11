import { route, searchProducts } from "@aisle/db";
import { adminContext } from "@/lib/server";

export const GET = route(async (req) => {
  const { store } = await adminContext(req, "promotions.manage");
  return { results: await searchProducts(store._id, new URL(req.url).searchParams.get("q") ?? "", { limit: 12 }) };
});
