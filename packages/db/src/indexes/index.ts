/**
 * Index design
 * ============
 *
 * Every index below exists because a specific, named query needs it — the
 * `serves` field says which. An index that serves no query is pure cost: it
 * slows every write and occupies RAM in the working set.
 *
 * Compound indexes follow the **ESR rule** (Equality, Sort, Range): fields
 * matched with equality first, then the sort key, then range-filtered fields.
 * That ordering lets Mongo walk the index in order and avoid an in-memory
 * SORT stage, which is capped at 100 MB and is the usual cause of slow
 * dashboards.
 *
 * Index kinds used, and the concept each demonstrates:
 *
 *   unique            entity integrity (no two products with one barcode)
 *   partial unique    uniqueness only among live rows (archived SKUs reusable)
 *   compound / ESR    multi-key query plans
 *   text (weighted)   full-text product search with relevance ranking
 *   TTL               server-side expiry: carts, QR tokens, OTP sessions
 *   2dsphere          geospatial store locator
 *   multikey          indexing inside arrays (sale line items, barcodes)
 *   sparse            optional fields without bloating the index
 */
import type { IndexDescription } from "mongodb";

export interface IndexSpec extends IndexDescription {
  serves: string;
}

export const indexes: Record<string, IndexSpec[]> = {
  stores: [
    { key: { code: 1 }, name: "uq_code", unique: true, serves: "Resolve a store from its code in every request" },
    { key: { location: "2dsphere" }, name: "geo_location", sparse: true, serves: "Shopper app: nearest store ($near)" },
  ],

  staff_users: [
    { key: { email: 1 }, name: "uq_email", unique: true, serves: "Staff login by email" },
    { key: { employeeCode: 1 }, name: "uq_employee_code", unique: true, serves: "Till login by employee code" },
    // NOT { storeIds, roles }: both are arrays, and MongoDB forbids a compound
    // index over two array fields ("cannot index parallel arrays") because the
    // index would need one entry per element of their cross product.
    { key: { storeIds: 1, isActive: 1 }, name: "store_staff", serves: "Admin staff list per store (multikey on storeIds)" },
  ],

  categories: [
    { key: { slug: 1 }, name: "uq_slug", unique: true, serves: "Category page by URL slug" },
    // Anchored prefix regex /^\/dairy/ can use an ascending index on path —
    // this is what makes "everything under Dairy" a range scan, not a tree walk.
    { key: { path: 1 }, name: "path", serves: "Subtree queries via anchored prefix regex on materialised path" },
    { key: { parentId: 1, displayOrder: 1 }, name: "children", serves: "Ordered children of a node (navigation menus)" },
  ],

  brands: [{ key: { slug: 1 }, name: "uq_slug", unique: true, serves: "Brand lookup" }],

  suppliers: [{ key: { code: 1 }, name: "uq_code", unique: true, serves: "Supplier lookup at goods-inward" }],

  products: [
    {
      key: { gtin: 1 },
      name: "uq_gtin_live",
      unique: true,
      // Partial: barcode-less loose produce has gtin=null, and archived
      // products release their barcode for re-use. A plain unique index would
      // reject the second null and block re-listing a product.
      partialFilterExpression: { gtin: { $type: "string" }, archivedAt: null },
      serves: "THE hot path: barcode scan at the till -> product",
    },
    { key: { sku: 1 }, name: "uq_sku", unique: true, serves: "Manual SKU entry at the till; supplier imports" },
    { key: { altBarcodes: 1 }, name: "alt_barcodes", sparse: true, serves: "Scan of a secondary barcode (multipacks), multikey" },
    {
      key: { categoryId: 1, isActive: 1, name: 1 },
      name: "category_browse",
      serves: "Shopper category page, sorted by name (E,E,S)",
    },
    { key: { brandId: 1, isActive: 1 }, name: "brand_browse", serves: "Brand page; promotion scope resolution" },
    {
      key: { name: "text", searchKeywords: "text", searchText: "text" },
      name: "txt_search",
      // Weights make a hit in the product NAME outrank a hit buried in the
      // ingredient list, so "milk" returns milk before milk chocolate.
      weights: { name: 10, searchKeywords: 6, searchText: 2 },
      default_language: "english",
      serves: "Shopper and till free-text search with $meta textScore ranking",
    },
  ],

  product_prices: [
    {
      // E (productId, storeId) + S (effectiveFrom desc). The current price is
      // the first document of this index range — a single index seek.
      key: { productId: 1, storeId: 1, effectiveFrom: -1 },
      name: "current_price",
      serves: "Resolve live price for a product at a store (find + sort + limit 1)",
    },
    {
      key: { productId: 1, storeId: 1 },
      name: "uq_open_price",
      unique: true,
      // At most ONE open-ended price row per product per store. Without this
      // a race between two price edits could leave two "current" prices.
      partialFilterExpression: { effectiveTo: null },
      serves: "Integrity: only one price in force at a time",
    },
    { key: { effectiveFrom: -1 }, name: "recent_changes", serves: "Admin price-change feed" },
  ],

  aisles: [{ key: { storeId: 1, code: 1 }, name: "uq_store_code", unique: true, serves: "Floor plan render" }],
  shelves: [
    { key: { storeId: 1, code: 1 }, name: "uq_store_code", unique: true, serves: "Shelf label lookup" },
    { key: { aisleId: 1, bay: 1, level: 1 }, name: "aisle_layout", serves: "Render one aisle's shelving" },
  ],
  planograms: [
    { key: { storeId: 1, productId: 1, isPrimaryLocation: -1 }, name: "where_is_it", serves: "\"Which shelf is the Amul milk on?\"" },
    { key: { shelfId: 1 }, name: "shelf_contents", serves: "What is on this shelf (3D map hover)" },
  ],

  inventory: [
    { key: { storeId: 1, productId: 1 }, name: "uq_store_product", unique: true, serves: "Stock check per scan; the row every sale decrements" },
    {
      key: { storeId: 1, onHand: 1 },
      name: "low_stock",
      serves: "Low-stock / out-of-stock report (range on onHand)",
    },
  ],

  batches: [
    {
      // FEFO: equality on store+product+status, SORT by expiry ascending.
      // The till takes the first row — the batch that expires soonest.
      key: { storeId: 1, productId: 1, status: 1, expiryDate: 1 },
      name: "fefo",
      serves: "Pick the batch to sell first (first-expiry-first-out)",
    },
    {
      key: { storeId: 1, status: 1, expiryDate: 1 },
      name: "expiring",
      serves: "Admin expiry radar: active batches expiring in the next N days",
    },
    { key: { storeId: 1, productId: 1, batchNumber: 1 }, name: "uq_batch", unique: true, serves: "Recall by batch number" },
  ],

  stock_ledger: [
    { key: { storeId: 1, productId: 1, occurredAt: -1 }, name: "product_history", serves: "Stock card: movements for one product, newest first" },
    { key: { referenceType: 1, referenceId: 1 }, name: "by_reference", serves: "All movements caused by one sale / GRN (audit trail)" },
    { key: { storeId: 1, type: 1, occurredAt: -1 }, name: "by_type", serves: "Wastage and adjustment reports" },
  ],

  customers: [
    { key: { phone: 1 }, name: "uq_phone", unique: true, serves: "Shopper OTP login; cashier attaches customer by phone" },
    { key: { email: 1 }, name: "uq_email", unique: true, partialFilterExpression: { email: { $type: "string" } }, serves: "Optional email, unique when present" },
    { key: { loyaltyTier: 1, lifetimeSpend: -1 }, name: "top_customers", serves: "Admin top-customers leaderboard" },
  ],

  carts: [
    { key: { deviceId: 1, storeId: 1, status: 1 }, name: "device_cart", serves: "Load the shopper's active cart on page open" },
    { key: { customerId: 1, status: 1, updatedAt: -1 }, name: "customer_carts", sparse: true, serves: "Logged-in shopper's cart across devices" },
    {
      key: { expiresAt: 1 },
      name: "ttl_expire",
      expireAfterSeconds: 0,
      // Only abandoned/active carts expire; checked-out carts are history.
      partialFilterExpression: { status: { $in: ["active", "abandoned"] } },
      serves: "TTL: Mongo's background monitor deletes stale carts — no cron job",
    },
  ],

  cart_tokens: [
    { key: { expiresAt: 1 }, name: "ttl_expire", expireAfterSeconds: 0, serves: "TTL: QR codes self-destruct after a few minutes" },
    { key: { cartId: 1 }, name: "by_cart", serves: "Invalidate older QR codes when a new one is issued" },
  ],

  sales: [
    { key: { billNumber: 1 }, name: "uq_bill_number", unique: true, serves: "Reprint / return by bill number; gapless series integrity" },
    {
      key: { clientRequestId: 1 },
      name: "uq_idempotency",
      unique: true,
      partialFilterExpression: { clientRequestId: { $type: "string" } },
      serves: "Idempotency: a till retrying on a flaky network gets the original sale back, never a double charge",
    },
    { key: { storeId: 1, status: 1, completedAt: -1 }, name: "store_sales", serves: "Admin live sales feed and all date-range analytics" },
    { key: { customerId: 1, completedAt: -1 }, name: "customer_history", sparse: true, serves: "Shopper app \"Your past orders\" and buy-again" },
    { key: { shiftId: 1, status: 1 }, name: "by_shift", serves: "Shift close: totals for the drawer reconciliation" },
    { key: { registerId: 1, status: 1, updatedAt: -1 }, name: "held_bills", serves: "Resume a held bill at this till" },
    // Multikey: one index entry per line item. Answers "who bought X".
    { key: { "items.productId": 1, completedAt: -1 }, name: "by_product", serves: "Product sales history; recall: which bills had batch Y" },
  ],

  sale_returns: [
    { key: { returnNumber: 1 }, name: "uq_return_number", unique: true, serves: "Return lookup" },
    { key: { saleId: 1 }, name: "by_sale", serves: "Prevent returning more than was sold" },
  ],

  registers: [{ key: { storeId: 1, code: 1 }, name: "uq_store_code", unique: true, serves: "Till selection" }],

  held_bills: [
    { key: { storeId: 1, createdAt: -1 }, name: "store_held", serves: "Any till in the store can resume a parked bill" },
    { key: { expiresAt: 1 }, name: "ttl_expire", expireAfterSeconds: 0, serves: "TTL: parked bills are cleared at end of day" },
  ],

  shifts: [
    {
      key: { registerId: 1 },
      name: "uq_open_shift_per_register",
      unique: true,
      partialFilterExpression: { status: "open" },
      serves: "Integrity: a till can have only ONE open shift at a time",
    },
    { key: { storeId: 1, openedAt: -1 }, name: "store_shifts", serves: "Admin shift history and variance report" },
  ],

  promotions: [
    { key: { code: 1 }, name: "uq_code", unique: true, serves: "Coupon entry at the till" },
    { key: { isActive: 1, validFrom: 1, validTo: 1 }, name: "live", serves: "Load currently-live promotions" },
  ],

  loyalty_ledger: [{ key: { customerId: 1, occurredAt: -1 }, name: "customer_points", serves: "Points history in the shopper app" }],

  goods_receipts: [
    { key: { grnNumber: 1 }, name: "uq_grn", unique: true, serves: "GRN lookup" },
    { key: { storeId: 1, receivedAt: -1 }, name: "store_grns", serves: "Inward register" },
  ],
  purchase_orders: [
    { key: { poNumber: 1 }, name: "uq_po", unique: true, serves: "PO lookup" },
    { key: { storeId: 1, status: 1, createdAt: -1 }, name: "open_pos", serves: "Open purchase orders" },
  ],
  stock_counts: [{ key: { countNumber: 1 }, name: "uq_count", unique: true, serves: "Count lookup" }],

  enrichment_cache: [
    { key: { expiresAt: 1 }, name: "ttl_expire", expireAfterSeconds: 0, serves: "TTL: refresh barcode data monthly" },
  ],

  search_query_log: [
    { key: { storeId: 1, resultCount: 1, searchedAt: -1 }, name: "zero_results", serves: "Admin: \"searched but not found\" demand report" },
    { key: { searchedAt: 1 }, name: "ttl_90d", expireAfterSeconds: 60 * 60 * 24 * 90, serves: "TTL: keep 90 days of search logs (data minimisation)" },
  ],

  audit_log: [
    { key: { entityType: 1, entityId: 1, occurredAt: -1 }, name: "entity_history", serves: "History of one record" },
    { key: { actorId: 1, occurredAt: -1 }, name: "actor_history", serves: "What did this user do" },
  ],

  product_requests: [
    {
      key: { storeId: 1, gtin: 1 },
      name: "uq_pending_per_barcode",
      unique: true,
      partialFilterExpression: { status: "pending" },
      serves: "Integrity: one open request per barcode per store, so two cashiers cannot queue duplicates",
    },
    { key: { storeId: 1, status: 1, createdAt: -1 }, name: "queue", serves: "The manager approval queue" },
    { key: { submittedBy: 1, createdAt: -1 }, name: "my_requests", serves: "A cashier sees their own requests and the outcome" },
  ],

  daily_sales_rollup: [{ key: { storeId: 1, date: -1 }, name: "store_days", serves: "Dashboard trend charts read the rollup, not raw sales" }],

  sessions: [
    { key: { expiresAt: 1 }, name: "ttl_expire", expireAfterSeconds: 0, serves: "TTL: sessions expire server-side" },
    { key: { subjectId: 1 }, name: "by_subject", serves: "Revoke all sessions for a user" },
  ],

  rate_limits: [{ key: { expiresAt: 1 }, name: "ttl_expire", expireAfterSeconds: 0, serves: "TTL: fixed-window rate-limit buckets" }],
};
