import { route, searchProducts } from "@aisle/db";
import { shopContext } from "@/lib/ctx";

export const GET = route(async (req) => {
  const { store, customer, deviceId } = await shopContext(req);
  const p = new URL(req.url).searchParams;
  const q = (p.get("q") ?? "").slice(0, 80);
  const results = await searchProducts(store._id, q, {
    limit: 40,
    categoryId: p.get("category") ?? undefined,
    dietary: (p.get("diet") as "veg" | null) ?? undefined,
    log: { deviceId, customerId: customer?._id ?? null },
  });
  return { query: q, results };
});
