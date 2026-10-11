import { route, searchProducts } from "@aisle/db";
import { tillContext } from "@/lib/server";

export const GET = route(async (req) => {
  const { store } = await tillContext(req);
  const q = new URL(req.url).searchParams.get("q") ?? "";
  return { results: await searchProducts(store._id, q, { limit: 24 }) };
});
