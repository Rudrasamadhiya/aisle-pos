/**
 * Analytics
 * =========
 *
 * Two tiers, the same split a data warehouse makes:
 *
 *  - **Live** questions about *today* ("how are we doing right now?") run
 *    directly on `sales`, served by the `store_sales` index. Today is small.
 *  - **Historical** trends ("last 90 days") read `daily_sales_rollup`, a
 *    materialised view rebuilt with `$merge`. Scanning 90 days of raw bills
 *    on every dashboard load is what makes dashboards slow; reading 90
 *    pre-aggregated rows is instant regardless of how big history gets.
 *
 * All day boundaries are computed in Asia/Kolkata. Grouping a UTC timestamp
 * by its UTC date puts every sale between midnight and 05:30 IST on the
 * wrong day — a classic bug in Indian-market dashboards.
 */
import type { Document } from "mongodb";
import { paise, type Paise } from "@aisle/core";
import { col } from "../client";

const TZ = "Asia/Kolkata";
const COMPLETED = { $in: ["completed", "partially_refunded"] };

/** Midnight IST for a date, as a UTC instant. */
export function startOfDayIST(d = new Date()): Date {
  const ist = new Date(d.getTime() + 5.5 * 3_600_000);
  ist.setUTCHours(0, 0, 0, 0);
  return new Date(ist.getTime() - 5.5 * 3_600_000);
}
const daysAgo = (n: number) => new Date(startOfDayIST().getTime() - n * 86_400_000);
const istDateString = (d: Date) => new Date(d.getTime() + 5.5 * 3_600_000).toISOString().slice(0, 10);

// ---------------------------------------------------------------------------
// Materialised daily rollup
// ---------------------------------------------------------------------------

/**
 * Rebuild `daily_sales_rollup` for a window with `$merge`.
 *
 * `$merge` upserts into the target by `_id` (`storeId:YYYY-MM-DD`), so
 * re-running it is idempotent: a late sale or a void simply recomputes that
 * day's row. This is incremental view maintenance in plain MongoDB.
 */
export async function refreshDailyRollup(opts: { storeId?: string; fromDaysAgo?: number } = {}): Promise<number> {
  const sales = await col("sales");
  const match: Document = { status: COMPLETED, completedAt: { $gte: daysAgo(opts.fromDaysAgo ?? 1) } };
  if (opts.storeId) match.storeId = opts.storeId;

  await sales
    .aggregate([
      { $match: match },
      {
        $addFields: {
          day: { $dateToString: { date: "$completedAt", format: "%Y-%m-%d", timezone: TZ } },
          discount: { $add: ["$itemDiscountTotal", "$billDiscountTotal"] },
          itemLines: { $size: { $filter: { input: "$items", cond: { $not: { $regexMatch: { input: "$$this.productId", regex: "^__" } } } } } },
        },
      },
      { $unwind: "$payments" },
      {
        $group: {
          _id: { storeId: "$storeId", day: "$day", sale: "$_id", method: "$payments.method" },
          amount: { $sum: "$payments.amount" },
          grandTotal: { $first: "$grandTotal" },
          grossSubtotal: { $first: "$grossSubtotal" },
          discount: { $first: "$discount" },
          taxTotal: { $first: "$taxTotal" },
          itemLines: { $first: "$itemLines" },
          customerId: { $first: "$customerId" },
          qr: { $first: { $cond: [{ $ifNull: ["$qrHandoff", false] }, 1, 0] } },
          secs: { $first: "$checkoutDurationSeconds" },
        },
      },
      {
        $group: {
          _id: { storeId: "$_id.storeId", day: "$_id.day", sale: "$_id.sale" },
          methods: { $push: { k: "$_id.method", v: "$amount" } },
          grandTotal: { $first: "$grandTotal" },
          grossSubtotal: { $first: "$grossSubtotal" },
          discount: { $first: "$discount" },
          taxTotal: { $first: "$taxTotal" },
          itemLines: { $first: "$itemLines" },
          customerId: { $first: "$customerId" },
          qr: { $first: "$qr" },
          secs: { $first: "$secs" },
        },
      },
      {
        $group: {
          _id: { storeId: "$_id.storeId", day: "$_id.day" },
          billCount: { $sum: 1 },
          itemCount: { $sum: "$itemLines" },
          grossSales: { $sum: "$grossSubtotal" },
          discountTotal: { $sum: "$discount" },
          taxTotal: { $sum: "$taxTotal" },
          netSales: { $sum: "$grandTotal" },
          qrHandoffBillCount: { $sum: "$qr" },
          averageCheckoutSeconds: { $avg: "$secs" },
          customers: { $addToSet: "$customerId" },
          methods: { $push: "$methods" },
        },
      },
      {
        $project: {
          _id: { $concat: ["$_id.storeId", ":", "$_id.day"] },
          storeId: "$_id.storeId",
          date: "$_id.day",
          billCount: 1,
          itemCount: 1,
          grossSales: 1,
          discountTotal: 1,
          taxTotal: 1,
          netSales: 1,
          qrHandoffBillCount: 1,
          averageCheckoutSeconds: { $round: [{ $ifNull: ["$averageCheckoutSeconds", 0] }, 0] },
          averageBasketValue: { $round: [{ $divide: ["$netSales", "$billCount"] }, 0] },
          averageBasketSize: { $round: [{ $divide: ["$itemCount", "$billCount"] }, 1] },
          uniqueCustomers: { $size: { $filter: { input: "$customers", cond: { $ne: ["$$this", null] } } } },
          paymentMix: {
            $arrayToObject: {
              $map: {
                input: { $setUnion: [{ $map: { input: { $reduce: { input: "$methods", initialValue: [], in: { $concatArrays: ["$$value", "$$this"] } } }, in: "$$this.k" } }] },
                as: "m",
                in: {
                  k: "$$m",
                  v: {
                    $sum: {
                      $map: {
                        input: { $filter: { input: { $reduce: { input: "$methods", initialValue: [], in: { $concatArrays: ["$$value", "$$this"] } } }, cond: { $eq: ["$$this.k", "$$m"] } } },
                        in: "$$this.v",
                      },
                    },
                  },
                },
              },
            },
          },
          newCustomers: { $literal: 0 },
          voidCount: { $literal: 0 },
          returnTotal: { $literal: 0 },
          computedAt: "$$NOW",
        },
      },
      { $merge: { into: "daily_sales_rollup", on: "_id", whenMatched: "replace", whenNotMatched: "insert" } },
    ])
    .toArray();

  const rollup = await col("daily_sales_rollup");
  return rollup.countDocuments(opts.storeId ? { storeId: opts.storeId } : {});
}

// ---------------------------------------------------------------------------
// Dashboard reads
// ---------------------------------------------------------------------------

export interface Kpi {
  value: number;
  previous: number;
  /** Fractional change vs the comparison window; null when there is no base. */
  change: number | null;
}
const kpi = (value: number, previous: number): Kpi => ({ value, previous, change: previous ? (value - previous) / previous : null });

async function windowStats(storeId: string, from: Date, to: Date) {
  const sales = await col("sales");
  const [r] = await sales
    .aggregate<{ net: number; bills: number; items: number; qr: number; secs: number | null; customers: number; discount: number }>([
      { $match: { storeId, status: COMPLETED, completedAt: { $gte: from, $lt: to } } },
      {
        $group: {
          _id: null,
          net: { $sum: "$grandTotal" },
          bills: { $sum: 1 },
          items: { $sum: { $size: "$items" } },
          qr: { $sum: { $cond: [{ $ifNull: ["$qrHandoff", false] }, 1, 0] } },
          secs: { $avg: "$checkoutDurationSeconds" },
          customers: { $addToSet: "$customerId" },
          discount: { $sum: { $add: ["$itemDiscountTotal", "$billDiscountTotal"] } },
        },
      },
      { $addFields: { customers: { $size: { $filter: { input: "$customers", cond: { $ne: ["$$this", null] } } } } } },
    ])
    .toArray();
  return r ?? { net: 0, bills: 0, items: 0, qr: 0, secs: null, customers: 0, discount: 0 };
}

/**
 * Today so far vs yesterday up to the SAME time of day. Comparing a partial
 * today with a full yesterday makes every morning look like a disaster.
 */
export async function overview(storeId: string) {
  const now = new Date();
  const today = startOfDayIST(now);
  const elapsed = now.getTime() - today.getTime();
  const yesterday = new Date(today.getTime() - 86_400_000);

  const [t, y, stock, expiring, margin] = await Promise.all([
    windowStats(storeId, today, now),
    windowStats(storeId, yesterday, new Date(yesterday.getTime() + elapsed)),
    col("v_stock_status").then((c) =>
      c.aggregate<{ _id: string; n: number; value: number }>([{ $match: { storeId } }, { $group: { _id: "$status", n: { $sum: 1 }, value: { $sum: "$stockValue" } } }]).toArray(),
    ),
    col("v_expiring_batches").then((c) => c.countDocuments({ storeId, daysToExpiry: { $lte: 7 } })),
    grossMargin(storeId, today, now),
  ]);

  const byStatus = Object.fromEntries(stock.map((s) => [s._id, s.n]));
  return {
    asOf: now,
    netSales: kpi(t.net, y.net),
    bills: kpi(t.bills, y.bills),
    averageBasket: kpi(t.bills ? Math.round(t.net / t.bills) : 0, y.bills ? Math.round(y.net / y.bills) : 0),
    itemsSold: kpi(t.items, y.items),
    qrShare: kpi(t.bills ? t.qr / t.bills : 0, y.bills ? y.qr / y.bills : 0),
    avgCheckoutSeconds: kpi(Math.round(t.secs ?? 0), Math.round(y.secs ?? 0)),
    customers: kpi(t.customers, y.customers),
    discounts: kpi(t.discount, y.discount),
    grossMarginPct: margin.marginPct,
    stockHealth: {
      outOfStock: byStatus.out_of_stock ?? 0,
      critical: byStatus.critical ?? 0,
      low: byStatus.low ?? 0,
      healthy: byStatus.healthy ?? 0,
      inventoryValue: paise(Math.round(stock.reduce((s, x) => s + (x.value ?? 0), 0))),
    },
    expiringThisWeek: expiring,
  };
}

/**
 * Gross margin from the cost recorded on each stock movement at the moment of
 * sale — FEFO batch cost, not today's cost — which is the accounting-correct
 * cost of goods sold.
 */
export async function grossMargin(storeId: string, from: Date, to: Date): Promise<{ revenueExTax: Paise; cogs: Paise; marginPct: number | null }> {
  const [sales, ledger] = await Promise.all([col("sales"), col("stockLedger")]);
  const [rev] = await sales
    .aggregate<{ v: number }>([{ $match: { storeId, status: COMPLETED, completedAt: { $gte: from, $lt: to } } }, { $group: { _id: null, v: { $sum: "$taxableTotal" } } }])
    .toArray();
  const [cost] = await ledger
    .aggregate<{ v: number }>([
      { $match: { storeId, type: "sale", occurredAt: { $gte: from, $lt: to } } },
      { $group: { _id: null, v: { $sum: { $multiply: [{ $abs: "$quantityDelta" }, { $ifNull: ["$unitCost", 0] }] } } } },
    ])
    .toArray();
  const revenue = rev?.v ?? 0;
  const cogs = cost?.v ?? 0;
  return { revenueExTax: paise(Math.round(revenue)), cogs: paise(Math.round(cogs)), marginPct: revenue > 0 ? (revenue - cogs) / revenue : null };
}

/** Daily series from the materialised rollup (today refreshed first). */
export async function salesTrend(storeId: string, days = 30) {
  await refreshDailyRollup({ storeId, fromDaysAgo: 1 });
  const rollup = await col<{ date: string; netSales: number; billCount: number; averageBasketValue: number; qrHandoffBillCount: number; averageCheckoutSeconds: number }>("daily_sales_rollup");
  const fromDate = istDateString(daysAgo(days - 1));
  const rows = await rollup.find({ storeId, date: { $gte: fromDate } }).sort({ date: 1 }).toArray();
  const byDate = new Map(rows.map((r) => [r.date, r]));
  // Fill gaps so the chart's x-axis is continuous: a day with no sales is a 0, not a missing point.
  const out = [];
  for (let i = days - 1; i >= 0; i -= 1) {
    const date = istDateString(daysAgo(i));
    const r = byDate.get(date);
    out.push({
      date,
      netSales: r?.netSales ?? 0,
      bills: r?.billCount ?? 0,
      averageBasket: r?.averageBasketValue ?? 0,
      qrBills: r?.qrHandoffBillCount ?? 0,
      averageCheckoutSeconds: r?.averageCheckoutSeconds ?? 0,
    });
  }
  return out;
}

/** Hourly revenue for today vs the same weekday average — the "pulse" chart. */
export async function hourlyToday(storeId: string) {
  const sales = await col("sales");
  const today = startOfDayIST();
  const [todayRows, baseline] = await Promise.all([
    sales
      .aggregate<{ _id: number; net: number; bills: number }>([
        { $match: { storeId, status: COMPLETED, completedAt: { $gte: today } } },
        { $group: { _id: { $hour: { date: "$completedAt", timezone: TZ } }, net: { $sum: "$grandTotal" }, bills: { $sum: 1 } } },
      ])
      .toArray(),
    sales
      .aggregate<{ _id: number; net: number }>([
        {
          $match: {
            storeId,
            status: COMPLETED,
            completedAt: { $gte: daysAgo(28), $lt: today },
            $expr: { $eq: [{ $dayOfWeek: { date: "$completedAt", timezone: TZ } }, { $dayOfWeek: { date: "$$NOW", timezone: TZ } }] },
          },
        },
        { $group: { _id: { $hour: { date: "$completedAt", timezone: TZ } }, net: { $sum: "$grandTotal" } } },
        { $project: { net: { $divide: ["$net", 4] } } },
      ])
      .toArray(),
  ]);
  const t = new Map(todayRows.map((r) => [r._id, r]));
  const b = new Map(baseline.map((r) => [r._id, r.net]));
  return Array.from({ length: 16 }, (_, i) => i + 7).map((hour) => ({
    hour,
    label: `${hour % 12 === 0 ? 12 : hour % 12}${hour < 12 ? "a" : "p"}`,
    today: t.get(hour)?.net ?? 0,
    bills: t.get(hour)?.bills ?? 0,
    typical: Math.round(b.get(hour) ?? 0),
  }));
}

/** Day-of-week x hour footfall heatmap for staffing decisions. */
export async function trafficHeatmap(storeId: string, days = 28) {
  const sales = await col("sales");
  const rows = await sales
    .aggregate<{ _id: { d: number; h: number }; bills: number; net: number }>([
      { $match: { storeId, status: COMPLETED, completedAt: { $gte: daysAgo(days) } } },
      {
        $group: {
          _id: { d: { $isoDayOfWeek: { date: "$completedAt", timezone: TZ } }, h: { $hour: { date: "$completedAt", timezone: TZ } } },
          bills: { $sum: 1 },
          net: { $sum: "$grandTotal" },
        },
      },
    ])
    .toArray();
  const weeks = days / 7;
  return rows.map((r) => ({ day: r._id.d, hour: r._id.h, bills: Math.round((r.bills / weeks) * 10) / 10, net: Math.round(r.net / weeks) }));
}

export async function topProducts(storeId: string, days = 7, limit = 10) {
  const sales = await col("sales");
  return sales
    .aggregate<{ productId: string; name: string; units: number; revenue: number; bills: number; imageUrl: string | null }>([
      { $match: { storeId, status: COMPLETED, completedAt: { $gte: daysAgo(days - 1) } } },
      { $unwind: "$items" },
      { $match: { "items.voided": false, "items.productId": { $not: /^__/ } } },
      { $group: { _id: "$items.productId", name: { $first: "$items.name" }, units: { $sum: "$items.quantity" }, revenue: { $sum: "$items.lineTotal" }, bills: { $sum: 1 } } },
      { $sort: { revenue: -1 } },
      { $limit: limit },
      { $lookup: { from: "products", localField: "_id", foreignField: "_id", as: "p", pipeline: [{ $project: { url: { $first: "$images.url" } } }] } },
      { $project: { _id: 0, productId: "$_id", name: 1, units: 1, revenue: 1, bills: 1, imageUrl: { $first: "$p.url" } } },
    ])
    .toArray();
}

/** Revenue by top-level department, resolved through the materialised path. */
export async function categoryMix(storeId: string, days = 30) {
  const sales = await col("sales");
  return sales
    .aggregate<{ department: string; revenue: number; units: number; share: number }>([
      { $match: { storeId, status: COMPLETED, completedAt: { $gte: daysAgo(days - 1) } } },
      { $unwind: "$items" },
      { $match: { "items.voided": false, "items.productId": { $not: /^__/ } } },
      { $group: { _id: "$items.categoryId", revenue: { $sum: "$items.lineTotal" }, units: { $sum: "$items.quantity" } } },
      { $lookup: { from: "categories", localField: "_id", foreignField: "_id", as: "c" } },
      { $addFields: { topSlug: { $arrayElemAt: [{ $split: [{ $first: "$c.path" }, "/"] }, 1] } } },
      { $lookup: { from: "categories", localField: "topSlug", foreignField: "slug", as: "top" } },
      { $group: { _id: { $ifNull: [{ $first: "$top.name" }, "Other"] }, revenue: { $sum: "$revenue" }, units: { $sum: "$units" } } },
      { $sort: { revenue: -1 } },
      { $group: { _id: null, rows: { $push: { department: "$_id", revenue: "$revenue", units: "$units" } }, total: { $sum: "$revenue" } } },
      { $unwind: "$rows" },
      { $project: { _id: 0, department: "$rows.department", revenue: "$rows.revenue", units: "$rows.units", share: { $cond: [{ $gt: ["$total", 0] }, { $divide: ["$rows.revenue", "$total"] }, 0] } } },
    ])
    .toArray();
}

export async function paymentMix(storeId: string, days = 30) {
  const sales = await col("sales");
  return sales
    .aggregate<{ method: string; amount: number; count: number }>([
      { $match: { storeId, status: COMPLETED, completedAt: { $gte: daysAgo(days - 1) } } },
      { $unwind: "$payments" },
      { $group: { _id: "$payments.method", amount: { $sum: "$payments.amount" }, count: { $sum: 1 } } },
      { $sort: { amount: -1 } },
      { $project: { _id: 0, method: "$_id", amount: 1, count: 1 } },
    ])
    .toArray();
}

/**
 * THE chart that justifies the project's headline feature: average checkout
 * time with the QR handoff versus without, per day. If the QR feature works,
 * the two lines separate.
 */
export async function qrImpact(storeId: string, days = 30) {
  const sales = await col("sales");
  const rows = await sales
    .aggregate<{ _id: { date: string; qr: boolean }; secs: number; bills: number; items: number }>([
      { $match: { storeId, status: COMPLETED, completedAt: { $gte: daysAgo(days - 1) }, checkoutDurationSeconds: { $gt: 0 } } },
      {
        $group: {
          _id: { date: { $dateToString: { date: "$completedAt", format: "%Y-%m-%d", timezone: TZ } }, qr: { $toBool: { $ifNull: ["$qrHandoff", false] } } },
          secs: { $avg: "$checkoutDurationSeconds" },
          bills: { $sum: 1 },
          items: { $avg: { $size: "$items" } },
        },
      },
      { $sort: { "_id.date": 1 } },
    ])
    .toArray();

  const byDate = new Map<string, { date: string; withQr: number | null; withoutQr: number | null; qrBills: number; otherBills: number }>();
  for (const r of rows) {
    const d = byDate.get(r._id.date) ?? { date: r._id.date, withQr: null, withoutQr: null, qrBills: 0, otherBills: 0 };
    if (r._id.qr) {
      d.withQr = Math.round(r.secs);
      d.qrBills = r.bills;
    } else {
      d.withoutQr = Math.round(r.secs);
      d.otherBills = r.bills;
    }
    byDate.set(r._id.date, d);
  }
  const series = [...byDate.values()];
  const totals = series.reduce(
    (acc, d) => {
      if (d.withQr !== null) {
        acc.qrSecs += d.withQr * d.qrBills;
        acc.qrBills += d.qrBills;
      }
      if (d.withoutQr !== null) {
        acc.otherSecs += d.withoutQr * d.otherBills;
        acc.otherBills += d.otherBills;
      }
      return acc;
    },
    { qrSecs: 0, qrBills: 0, otherSecs: 0, otherBills: 0 },
  );
  const avgQr = totals.qrBills ? totals.qrSecs / totals.qrBills : null;
  const avgOther = totals.otherBills ? totals.otherSecs / totals.otherBills : null;
  return {
    series,
    averageWithQr: avgQr ? Math.round(avgQr) : null,
    averageWithout: avgOther ? Math.round(avgOther) : null,
    reduction: avgQr && avgOther ? 1 - avgQr / avgOther : null,
    adoption: totals.qrBills + totals.otherBills ? totals.qrBills / (totals.qrBills + totals.otherBills) : 0,
  };
}

export async function cashierLeaderboard(storeId: string, days = 7) {
  const sales = await col("sales");
  return sales
    .aggregate<{ cashierId: string; name: string; bills: number; revenue: number; avgSeconds: number; voids: number }>([
      { $match: { storeId, completedAt: { $gte: daysAgo(days - 1) }, status: { $in: ["completed", "partially_refunded", "voided"] } } },
      {
        $group: {
          _id: "$cashierId",
          bills: { $sum: { $cond: [{ $ne: ["$status", "voided"] }, 1, 0] } },
          revenue: { $sum: { $cond: [{ $ne: ["$status", "voided"] }, "$grandTotal", 0] } },
          avgSeconds: { $avg: "$checkoutDurationSeconds" },
          voids: { $sum: { $cond: [{ $eq: ["$status", "voided"] }, 1, 0] } },
        },
      },
      { $lookup: { from: "staff_users", localField: "_id", foreignField: "_id", as: "u", pipeline: [{ $project: { name: 1 } }] } },
      { $project: { _id: 0, cashierId: "$_id", name: { $first: "$u.name" }, bills: 1, revenue: 1, avgSeconds: { $round: [{ $ifNull: ["$avgSeconds", 0] }, 0] }, voids: 1 } },
      { $sort: { revenue: -1 } },
    ])
    .toArray();
}

/**
 * Demand the store failed to meet: searches that returned nothing, or
 * returned only out-of-stock items. A buyer's most actionable report.
 */
export async function unmetDemand(storeId: string, days = 14) {
  const logs = await col("searchQueryLog");
  return logs
    .aggregate<{ query: string; searches: number; zeroResults: number; lastSearched: Date }>([
      { $match: { storeId, searchedAt: { $gte: daysAgo(days) } } },
      {
        $group: {
          _id: "$normalizedQuery",
          searches: { $sum: 1 },
          zeroResults: { $sum: { $cond: [{ $eq: ["$resultCount", 0] }, 1, 0] } },
          converted: { $sum: { $cond: ["$addedToCart", 1, 0] } },
          lastSearched: { $max: "$searchedAt" },
        },
      },
      { $match: { $or: [{ zeroResults: { $gt: 0 } }, { converted: 0, searches: { $gte: 3 } }] } },
      { $sort: { zeroResults: -1, searches: -1 } },
      { $limit: 25 },
      { $project: { _id: 0, query: "$_id", searches: 1, zeroResults: 1, converted: 1, lastSearched: 1 } },
    ])
    .toArray();
}

export async function liveFeed(storeId: string, limit = 12) {
  const sales = await col("sales");
  return sales
    .aggregate([
      { $match: { storeId, status: { $in: ["completed", "voided"] } } },
      { $sort: { completedAt: -1 } },
      { $limit: limit },
      { $lookup: { from: "staff_users", localField: "cashierId", foreignField: "_id", as: "c", pipeline: [{ $project: { name: 1 } }] } },
      { $lookup: { from: "registers", localField: "registerId", foreignField: "_id", as: "r", pipeline: [{ $project: { code: 1 } }] } },
      {
        $project: {
          billNumber: 1,
          grandTotal: 1,
          status: 1,
          completedAt: 1,
          itemCount: { $size: "$items" },
          methods: "$payments.method",
          qr: { $toBool: { $ifNull: ["$qrHandoff", false] } },
          cashier: { $first: "$c.name" },
          register: { $first: "$r.code" },
        },
      },
    ])
    .toArray();
}

/** Sales intensity per aisle — feeds the 3D floor heatmap in the admin portal. */
export async function aisleHeat(storeId: string, days = 7) {
  const sales = await col("sales");
  const rows = await sales
    .aggregate<{ aisleId: string; code: string; name: string; revenue: number; units: number; position: { x: number; y: number; rotationDeg: number }; lengthM: number }>([
      { $match: { storeId, status: COMPLETED, completedAt: { $gte: daysAgo(days - 1) } } },
      { $unwind: "$items" },
      { $match: { "items.productId": { $not: /^__/ } } },
      { $group: { _id: "$items.productId", revenue: { $sum: "$items.lineTotal" }, units: { $sum: "$items.quantity" } } },
      { $lookup: { from: "planograms", let: { pid: "$_id" }, pipeline: [{ $match: { $expr: { $and: [{ $eq: ["$productId", "$$pid"] }, { $eq: ["$storeId", storeId] }] }, isPrimaryLocation: true } }], as: "pl" } },
      { $unwind: "$pl" },
      { $lookup: { from: "shelves", localField: "pl.shelfId", foreignField: "_id", as: "sh" } },
      { $unwind: "$sh" },
      { $group: { _id: "$sh.aisleId", revenue: { $sum: "$revenue" }, units: { $sum: "$units" } } },
      { $lookup: { from: "aisles", localField: "_id", foreignField: "_id", as: "a" } },
      { $unwind: "$a" },
      { $project: { _id: 0, aisleId: "$_id", code: "$a.code", name: "$a.name", revenue: 1, units: 1, position: "$a.position", lengthM: "$a.lengthM" } },
    ])
    .toArray();
  const aisles = await col("aisles");
  const all = await aisles.find({ storeId }).sort({ sequence: 1 }).toArray();
  const byId = new Map(rows.map((r) => [r.aisleId, r]));
  const max = Math.max(1, ...rows.map((r) => r.revenue));
  return all.map((a) => {
    const r = byId.get(a._id as string);
    return {
      aisleId: a._id as string,
      code: a.code as string,
      name: a.name as string,
      position: a.position as { x: number; y: number; rotationDeg: number },
      lengthM: a.lengthM as number,
      revenue: r?.revenue ?? 0,
      units: r?.units ?? 0,
      intensity: (r?.revenue ?? 0) / max,
    };
  });
}

export type { Paise };

// ---------------------------------------------------------------------------
// Owner / manager summaries
// ---------------------------------------------------------------------------

function istParts(d: Date) {
  const ist = new Date(d.getTime() + 5.5 * 3_600_000);
  return { y: ist.getUTCFullYear(), m: ist.getUTCMonth(), day: ist.getUTCDate() };
}
/** Midnight IST on the 1st of the month containing `d` (offset by `monthsBack`). */
function monthStartIST(d: Date, monthsBack = 0): Date {
  const { y, m } = istParts(d);
  return new Date(Date.UTC(y, m - monthsBack, 1) - 5.5 * 3_600_000);
}

/**
 * Month-to-date against the same number of days last month, so the 10th of
 * October compares with 1–10 September, not with all of September.
 */
export async function monthSummary(storeId: string) {
  const now = new Date();
  const thisStart = monthStartIST(now);
  const lastStart = monthStartIST(now, 1);
  const elapsed = now.getTime() - thisStart.getTime();
  const lastSameMoment = new Date(Math.min(lastStart.getTime() + elapsed, thisStart.getTime()));

  const [cur, prev] = await Promise.all([windowStats(storeId, thisStart, now), windowStats(storeId, lastStart, lastSameMoment)]);
  const margin = await grossMargin(storeId, thisStart, now);
  const { day } = istParts(now);
  const daysInMonth = new Date(Date.UTC(istParts(now).y, istParts(now).m + 1, 0)).getUTCDate();
  return {
    label: now.toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "Asia/Kolkata" }),
    netSales: kpi(cur.net, prev.net),
    bills: kpi(cur.bills, prev.bills),
    averageBasket: kpi(cur.bills ? Math.round(cur.net / cur.bills) : 0, prev.bills ? Math.round(prev.net / prev.bills) : 0),
    customers: kpi(cur.customers, prev.customers),
    grossMarginPct: margin.marginPct,
    grossProfit: margin.revenueExTax - margin.cogs,
    /** Simple run-rate projection for the full month. */
    projectedNetSales: day > 0 ? Math.round((cur.net / day) * daysInMonth) : 0,
    dayOfMonth: day,
    daysInMonth,
  };
}

/** Who worked which counter today, with their takings and drawer result. */
export async function countersToday(storeId: string) {
  const view = await col("v_shift_summary");
  const sales = await col("sales");
  const today = startOfDayIST();
  const shifts = await view
    .find({ storeId, $or: [{ openedAt: { $gte: today } }, { status: "open" }] })
    .sort({ registerCode: 1, openedAt: 1 })
    .toArray();
  const perShift = await sales
    .aggregate<{ _id: string; qr: number; avgSecs: number | null; items: number }>([
      { $match: { storeId, shiftId: { $in: shifts.map((s) => s._id) }, status: "completed" } },
      { $group: { _id: "$shiftId", qr: { $sum: { $cond: [{ $ifNull: ["$qrHandoff", false] }, 1, 0] } }, avgSecs: { $avg: "$checkoutDurationSeconds" }, items: { $sum: { $size: "$items" } } } },
    ])
    .toArray();
  const extra = new Map(perShift.map((p) => [p._id, p]));
  return shifts.map((s) => ({
    shiftId: s._id as string,
    registerCode: s.registerCode as string,
    cashierName: s.cashierName as string,
    status: s.status as string,
    openedAt: s.openedAt as Date,
    closedAt: (s.closedAt as Date | null) ?? null,
    salesCount: s.salesCount as number,
    salesTotal: s.salesTotal as number,
    voidCount: s.voidCount as number,
    expectedCash: s.expectedCash as number,
    declaredCash: (s.declaredCash as number | null) ?? null,
    variance: (s.variance as number | null) ?? null,
    varianceFlag: s.varianceFlag as string,
    qrBills: extra.get(s._id as string)?.qr ?? 0,
    avgCheckoutSeconds: Math.round(extra.get(s._id as string)?.avgSecs ?? 0),
    itemsScanned: extra.get(s._id as string)?.items ?? 0,
  }));
}

/** Catalogue and stock headline numbers. */
export async function catalogStats(storeId: string) {
  const [products, categories, stockView, requests] = await Promise.all([col("products"), col("categories"), col("v_stock_status"), col("productRequests")]);
  const [total, active, cats, pending, stock] = await Promise.all([
    products.countDocuments({ archivedAt: null }),
    products.countDocuments({ archivedAt: null, isActive: true }),
    categories.countDocuments({ depth: { $gte: 1 } }),
    requests.countDocuments({ storeId, status: "pending" }),
    stockView.aggregate<{ _id: string; n: number; units: number; value: number }>([{ $match: { storeId } }, { $group: { _id: "$status", n: { $sum: 1 }, units: { $sum: "$onHand" }, value: { $sum: "$stockValue" } } }]).toArray(),
  ]);
  const by = Object.fromEntries(stock.map((s) => [s._id, s]));
  return {
    totalProducts: total,
    activeProducts: active,
    categories: cats,
    pendingRequests: pending,
    outOfStock: by.out_of_stock?.n ?? 0,
    critical: by.critical?.n ?? 0,
    low: by.low?.n ?? 0,
    healthy: by.healthy?.n ?? 0,
    unitsOnHand: stock.reduce((s, x) => s + x.units, 0),
    inventoryValue: Math.round(stock.reduce((s, x) => s + (x.value ?? 0), 0)),
  };
}

/**
 * Dead stock: products holding stock that have not sold in N days. Money
 * sitting on a shelf — the first thing an owner should mark down or stop
 * reordering.
 */
export async function deadStock(storeId: string, days = 21, limit = 15) {
  const view = await col("v_stock_status");
  const since = new Date(Date.now() - days * 86_400_000);
  return view
    .find({ storeId, onHand: { $gt: 0 }, $or: [{ lastSoldAt: null }, { lastSoldAt: { $lt: since } }] })
    .sort({ stockValue: -1 })
    .limit(limit)
    .project({ productId: 1, name: 1, imageUrl: 1, onHand: 1, stockValue: 1, lastSoldAt: 1, categoryName: 1 })
    .toArray();
}

/** Recent price changes and catalogue edits, for the manager's activity feed. */
export async function recentActivity(storeId: string, limit = 20) {
  const log = await col("auditLog");
  return log
    .aggregate([
      { $match: { $or: [{ storeId }, { storeId: null }], action: { $not: /^sale\.complete$/ } } },
      { $sort: { occurredAt: -1 } },
      { $limit: limit },
      { $lookup: { from: "staff_users", localField: "actorId", foreignField: "_id", as: "a", pipeline: [{ $project: { name: 1 } }] } },
      { $project: { action: 1, entityType: 1, entityId: 1, after: 1, occurredAt: 1, actorName: { $first: "$a.name" } } },
    ])
    .toArray();
}
