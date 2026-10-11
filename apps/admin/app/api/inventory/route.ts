import { expiringBatches, route, stockList } from "@aisle/db";
import { adminContext } from "@/lib/server";

export const GET = route(async (req) => {
  const { store } = await adminContext(req, "inventory.view");
  const p = new URL(req.url).searchParams;
  const status = p.get("status") as "out_of_stock" | "critical" | "low" | "healthy" | null;
  const [rows, expiring] = await Promise.all([stockList(store._id, { status: status ?? undefined, q: p.get("q") ?? undefined, limit: 1000 }), expiringBatches(store._id, 30)]);
  return { rows, expiring };
});
