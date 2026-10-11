import { catalogStats, monthSummary, overview, route } from "@aisle/db";
import { can } from "@aisle/core";
import { adminContext } from "@/lib/server";

/** Headline numbers. Profit figures are stripped for roles without dashboard.margin. */
export const GET = route(async (req) => {
  const { user, store } = await adminContext(req, "dashboard.view");
  const [today, month, catalog] = await Promise.all([overview(store._id), monthSummary(store._id), catalogStats(store._id)]);
  const showMargin = can(user, "dashboard.margin");
  return {
    today: showMargin ? today : { ...today, grossMarginPct: null },
    month: showMargin ? month : { ...month, grossMarginPct: null, grossProfit: null },
    catalog,
    showMargin,
  };
});
