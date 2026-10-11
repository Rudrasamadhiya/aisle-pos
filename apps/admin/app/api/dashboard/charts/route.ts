import { categoryMix, hourlyToday, paymentMix, qrImpact, route, salesTrend, topProducts } from "@aisle/db";
import { adminContext } from "@/lib/server";

export const GET = route(async (req) => {
  const { store } = await adminContext(req, "dashboard.view");
  const days = Math.min(Math.max(Number(new URL(req.url).searchParams.get("days")) || 30, 7), 90);
  const [trend, hourly, categories, payments, top, qr] = await Promise.all([
    salesTrend(store._id, days),
    hourlyToday(store._id),
    categoryMix(store._id, days),
    paymentMix(store._id, days),
    topProducts(store._id, Math.min(days, 30), 8),
    qrImpact(store._id, days),
  ]);
  return { days, trend, hourly, categories, payments, top, qr };
});
