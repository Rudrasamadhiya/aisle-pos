/**
 * Read-only views
 * ===============
 *
 * MongoDB views are the direct analogue of SQL `CREATE VIEW`: a named,
 * stored aggregation pipeline evaluated on read. They hold no data of their
 * own, always reflect current state, and are read-only.
 *
 * Each one also documents a modelling decision — the view is where the
 * "relational" shape is recovered from the document shape.
 *
 * Views are virtual, so expensive ones are NOT used on hot paths; the
 * dashboard trend charts read the materialised `daily_sales_rollup` instead
 * (see ./analytics.ts `refreshDailyRollup`). The view vs materialised-view
 * trade-off is exactly the SQL one: freshness against read cost.
 */
import type { Document } from "mongodb";

export interface ViewSpec {
  name: string;
  viewOn: string;
  pipeline: Document[];
  description: string;
}

export const views: ViewSpec[] = [
  {
    name: "v_sale_lines",
    viewOn: "sales",
    description:
      "One row per sold line item: the flat 'fact table' an analyst expects. " +
      "Sales embed their items (correct for OLTP: one atomic document per bill); " +
      "$unwind recovers the normalised form for OLAP-style queries.",
    pipeline: [
      { $match: { status: { $in: ["completed", "partially_refunded"] } } },
      { $unwind: { path: "$items", includeArrayIndex: "lineIndex" } },
      { $match: { "items.voided": false } },
      {
        $project: {
          _id: { $concat: ["$_id", ":", { $toString: "$items.lineNo" }] },
          saleId: "$_id",
          billNumber: 1,
          storeId: 1,
          registerId: 1,
          cashierId: 1,
          customerId: 1,
          completedAt: 1,
          hourOfDay: { $hour: { date: "$completedAt", timezone: "Asia/Kolkata" } },
          dayOfWeek: { $dayOfWeek: { date: "$completedAt", timezone: "Asia/Kolkata" } },
          productId: "$items.productId",
          name: "$items.name",
          categoryId: "$items.categoryId",
          quantity: "$items.quantity",
          unitPrice: "$items.unitPrice",
          discount: "$items.discount",
          taxableValue: "$items.taxableValue",
          tax: { $add: ["$items.cgst", "$items.sgst", "$items.igst"] },
          lineTotal: "$items.lineTotal",
          capturedVia: "$items.capturedVia",
        },
      },
    ],
  },

  {
    name: "v_stock_status",
    viewOn: "inventory",
    description:
      "Inventory joined to product and category with a derived stock status. " +
      "Equivalent to a three-way JOIN with a CASE expression.",
    pipeline: [
      { $lookup: { from: "products", localField: "productId", foreignField: "_id", as: "product" } },
      { $unwind: "$product" },
      { $match: { "product.archivedAt": null } },
      { $lookup: { from: "categories", localField: "product.categoryId", foreignField: "_id", as: "category" } },
      { $unwind: { path: "$category", preserveNullAndEmptyArrays: true } },
      {
        $addFields: {
          available: { $max: [0, { $subtract: ["$onHand", "$reserved"] }] },
        },
      },
      {
        $project: {
          storeId: 1,
          productId: 1,
          sku: "$product.sku",
          gtin: "$product.gtin",
          name: "$product.name",
          imageUrl: { $first: "$product.images.url" },
          categoryName: "$category.name",
          categoryPath: "$category.path",
          onHand: 1,
          reserved: 1,
          available: 1,
          reorderLevel: 1,
          reorderQuantity: 1,
          avgCostPrice: 1,
          stockValue: { $multiply: ["$onHand", { $ifNull: ["$avgCostPrice", 0] }] },
          status: {
            $switch: {
              branches: [
                { case: { $lte: ["$available", 0] }, then: "out_of_stock" },
                { case: { $lte: ["$available", "$safetyStock"] }, then: "critical" },
                { case: { $lte: ["$available", "$reorderLevel"] }, then: "low" },
              ],
              default: "healthy",
            },
          },
          lastSoldAt: 1,
          lastReceivedAt: 1,
        },
      },
    ],
  },

  {
    name: "v_expiring_batches",
    viewOn: "batches",
    description:
      "Active batches with stock remaining, days-to-expiry and the cost value at risk. " +
      "Drives the admin expiry radar and markdown suggestions.",
    pipeline: [
      { $match: { status: "active", quantityRemaining: { $gt: 0 }, expiryDate: { $ne: null } } },
      {
        $addFields: {
          daysToExpiry: {
            $dateDiff: { startDate: "$$NOW", endDate: "$expiryDate", unit: "day", timezone: "Asia/Kolkata" },
          },
          valueAtRisk: { $multiply: ["$quantityRemaining", "$costPrice"] },
        },
      },
      { $lookup: { from: "products", localField: "productId", foreignField: "_id", as: "product" } },
      { $unwind: "$product" },
      {
        $project: {
          storeId: 1,
          productId: 1,
          batchNumber: 1,
          expiryDate: 1,
          daysToExpiry: 1,
          quantityRemaining: 1,
          costPrice: 1,
          mrp: 1,
          valueAtRisk: 1,
          name: "$product.name",
          sku: "$product.sku",
          imageUrl: { $first: "$product.images.url" },
          urgency: {
            $switch: {
              branches: [
                { case: { $lt: ["$daysToExpiry", 0] }, then: "expired" },
                { case: { $lte: ["$daysToExpiry", 3] }, then: "critical" },
                { case: { $lte: ["$daysToExpiry", 7] }, then: "soon" },
                { case: { $lte: ["$daysToExpiry", 30] }, then: "watch" },
              ],
              default: "ok",
            },
          },
        },
      },
    ],
  },

  {
    name: "v_current_prices",
    viewOn: "product_prices",
    description:
      "The price in force for every product/store: rows with no end date and a start in the past. " +
      "Point-in-time correctness comes from effective dating, not from overwriting a field.",
    pipeline: [
      { $match: { effectiveTo: null, $expr: { $lte: ["$effectiveFrom", "$$NOW"] } } },
      {
        $project: {
          productId: 1,
          storeId: 1,
          sellingPrice: 1,
          mrp: 1,
          costPrice: 1,
          effectiveFrom: 1,
          reason: 1,
          marginPct: {
            $cond: [
              { $gt: ["$sellingPrice", 0] },
              {
                $round: [
                  { $multiply: [{ $divide: [{ $subtract: ["$sellingPrice", { $ifNull: ["$costPrice", "$sellingPrice"] }] }, "$sellingPrice"] }, 100] },
                  1,
                ],
              },
              null,
            ],
          },
        },
      },
    ],
  },

  {
    name: "v_shift_summary",
    viewOn: "shifts",
    description: "Shift reconciliation with cashier name and the variance flag a loss-prevention manager reads.",
    pipeline: [
      { $lookup: { from: "staff_users", localField: "cashierId", foreignField: "_id", as: "cashier" } },
      { $unwind: "$cashier" },
      { $lookup: { from: "registers", localField: "registerId", foreignField: "_id", as: "register" } },
      { $unwind: "$register" },
      {
        $project: {
          storeId: 1,
          openedAt: 1,
          closedAt: 1,
          status: 1,
          cashierName: "$cashier.name",
          registerCode: "$register.code",
          openingFloat: 1,
          expectedCash: 1,
          declaredCash: 1,
          variance: 1,
          salesCount: 1,
          salesTotal: 1,
          voidCount: 1,
          varianceFlag: {
            $switch: {
              branches: [
                { case: { $eq: ["$variance", null] }, then: "pending" },
                { case: { $lte: [{ $abs: "$variance" }, 1000] }, then: "ok" },
                { case: { $lte: [{ $abs: "$variance" }, 10000] }, then: "review" },
              ],
              default: "investigate",
            },
          },
        },
      },
    ],
  },
];
