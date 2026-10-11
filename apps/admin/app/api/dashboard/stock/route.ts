import { deadStock, expiringBatches, liveFeed, route, stockList } from "@aisle/db";
import { adminContext } from "@/lib/server";

export const GET = route(async (req) => {
  const { store } = await adminContext(req, "dashboard.view");
  const [critical, low, out, expiring, dead, feed] = await Promise.all([
    stockList(store._id, { status: "critical", limit: 20 }),
    stockList(store._id, { status: "low", limit: 20 }),
    stockList(store._id, { status: "out_of_stock", limit: 20 }),
    expiringBatches(store._id, 7),
    deadStock(store._id, 21, 8),
    liveFeed(store._id, 10),
  ]);
  return { lowStock: [...out, ...critical, ...low].slice(0, 12), counts: { out: out.length, critical: critical.length, low: low.length }, expiring: expiring.slice(0, 10), dead, feed };
});
