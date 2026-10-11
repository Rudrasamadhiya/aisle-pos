/**
 * Catalogue service — the read path shared by all three surfaces.
 *
 * The shopper asks four questions about a product, and each maps onto one
 * collection:
 *
 *   What is it?        products          (read-mostly, shared across stores)
 *   What does it cost? product_prices    (effective-dated, store overrides)
 *   Is it in stock?    inventory         (write-hot, per store)
 *   Where is it?       planograms+shelves+aisles (per store)
 *
 * They are separate collections because they change at completely different
 * rates and scopes. The cost is that a product card needs four lookups; this
 * module batches them (`$in` over the whole page) so a 24-item results page is
 * five queries total, not 96.
 */
import type { ClientSession, Filter } from "mongodb";
import {
  classifyScanInput,
  parseBarcode,
  type Aisle,
  type Category,
  type Inventory,
  type Paise,
  type Planogram,
  type Product,
  type ProductPrice,
  type Shelf,
  type Brand,
  ulid,
} from "@aisle/core";
import { col } from "../client";

export interface ShelfLocation {
  aisleCode: string;
  aisleName: string;
  shelfCode: string;
  bay: number;
  level: number;
  side: "left" | "right";
  /** "Aisle A3 · Dairy & Chilled · bay 4, 2nd shelf from the floor, on your left" */
  directions: string;
  position: { x: number; y: number; rotationDeg: number };
  aisleSequence: number;
}

export type StockState = "in_stock" | "low" | "out_of_stock";

export interface ProductCard {
  id: string;
  gtin: string | null;
  sku: string;
  name: string;
  brand: string | null;
  categoryId: string;
  imageUrl: string | null;
  imageAlt: string;
  netQuantityLabel: string | null;
  unitOfMeasure: Product["unitOfMeasure"];
  dietaryMark: Product["dietaryMark"] | null;
  gstSlab: Product["gstSlab"];
  mrp: Paise;
  price: Paise;
  /** Percent below MRP, for the "x% off" badge. */
  discountPct: number;
  /** When this price took effect — "price updated 2 h ago". */
  priceSince: Date | null;
  stock: { state: StockState; available: number };
  location: ShelfLocation | null;
  isPerishable: boolean;
  soldByWeight: boolean;
}

const ORDINAL = ["", "bottom", "2nd", "3rd", "4th", "5th", "top"];

function describeLocation(aisle: Aisle, shelf: Shelf): string {
  const level = shelf.level >= 5 ? "top" : `${ORDINAL[shelf.level] ?? `${shelf.level}th`}`;
  const levelText = level === "bottom" || level === "top" ? `${level} shelf` : `${level} shelf from the floor`;
  return `Aisle ${aisle.code} · ${aisle.name} · bay ${shelf.bay}, ${levelText}, on your ${shelf.side}`;
}

function quantityLabel(p: Product): string | null {
  if (!p.netQuantity || !p.netQuantityUnit) return null;
  const v = p.netQuantity;
  switch (p.netQuantityUnit) {
    case "g":
      return v >= 1000 ? `${+(v / 1000).toFixed(2)} kg` : `${v} g`;
    case "ml":
      return v >= 1000 ? `${+(v / 1000).toFixed(2)} L` : `${v} ml`;
    case "kg":
      return `${v} kg`;
    case "litre":
      return `${v} L`;
    default:
      return `${v} ${p.netQuantityUnit}`;
  }
}

// ---------------------------------------------------------------------------
// Batched resolvers
// ---------------------------------------------------------------------------

/**
 * Current price per product for a store: store override if present, else the
 * chain default. One query for the whole page. The `current_price` index
 * (productId, storeId, effectiveFrom desc) serves it.
 */
export async function resolvePrices(
  storeId: string,
  productIds: string[],
  session?: ClientSession,
): Promise<Map<string, ProductPrice>> {
  if (productIds.length === 0) return new Map();
  const prices = await col<ProductPrice>("productPrices");
  const now = new Date();
  const rows = await prices
    .find(
      {
        productId: { $in: productIds },
        storeId: { $in: [storeId, null] },
        effectiveFrom: { $lte: now },
        effectiveTo: null,
      },
      session ? { session } : {},
    )
    .toArray();

  const out = new Map<string, ProductPrice>();
  for (const row of rows) {
    const existing = out.get(row.productId);
    // Store-specific beats chain-wide; among equals, newer wins.
    if (
      !existing ||
      (row.storeId !== null && existing.storeId === null) ||
      (row.storeId === existing.storeId && row.effectiveFrom > existing.effectiveFrom)
    ) {
      out.set(row.productId, row);
    }
  }
  return out;
}

export async function resolveStock(
  storeId: string,
  productIds: string[],
  session?: ClientSession,
): Promise<Map<string, Inventory>> {
  if (productIds.length === 0) return new Map();
  const inv = await col<Inventory>("inventory");
  const rows = await inv.find({ storeId, productId: { $in: productIds } }, session ? { session } : {}).toArray();
  return new Map(rows.map((r) => [r.productId, r]));
}

export function stockStateOf(inv: Inventory | undefined): { state: StockState; available: number } {
  if (!inv) return { state: "out_of_stock", available: 0 };
  const available = Math.max(0, inv.onHand - inv.reserved);
  if (available <= 0) return { state: "out_of_stock", available: 0 };
  if (available <= Math.max(inv.reorderLevel, inv.safetyStock)) return { state: "low", available };
  return { state: "in_stock", available };
}

export async function resolveLocations(storeId: string, productIds: string[]): Promise<Map<string, ShelfLocation>> {
  if (productIds.length === 0) return new Map();
  const [planograms, shelves, aisles] = await Promise.all([
    col<Planogram>("planograms"),
    col<Shelf>("shelves"),
    col<Aisle>("aisles"),
  ]);
  const placements = await planograms
    .find({ storeId, productId: { $in: productIds } })
    .sort({ isPrimaryLocation: -1 })
    .toArray();
  if (placements.length === 0) return new Map();

  const shelfIds = [...new Set(placements.map((p) => p.shelfId))];
  const shelfRows = await shelves.find({ _id: { $in: shelfIds } }).toArray();
  const shelfById = new Map(shelfRows.map((s) => [s._id, s]));
  const aisleRows = await aisles.find({ _id: { $in: [...new Set(shelfRows.map((s) => s.aisleId))] } }).toArray();
  const aisleById = new Map(aisleRows.map((a) => [a._id, a]));

  const out = new Map<string, ShelfLocation>();
  for (const p of placements) {
    if (out.has(p.productId)) continue; // primary location sorted first
    const shelf = shelfById.get(p.shelfId);
    const aisle = shelf ? aisleById.get(shelf.aisleId) : undefined;
    if (!shelf || !aisle) continue;
    out.set(p.productId, {
      aisleCode: aisle.code,
      aisleName: aisle.name,
      shelfCode: shelf.code,
      bay: shelf.bay,
      level: shelf.level,
      side: shelf.side,
      directions: describeLocation(aisle, shelf),
      position: aisle.position,
      aisleSequence: aisle.sequence,
    });
  }
  return out;
}

async function resolveBrands(ids: Array<string | null | undefined>): Promise<Map<string, string>> {
  const clean = [...new Set(ids.filter((x): x is string => Boolean(x)))];
  if (clean.length === 0) return new Map();
  const brands = await col<Brand>("brands");
  const rows = await brands.find({ _id: { $in: clean } }, { projection: { name: 1 } }).toArray();
  return new Map(rows.map((b) => [b._id, b.name]));
}

/** Hydrate raw products into cards with price, stock and shelf location. */
export async function toCards(storeId: string, products: Product[]): Promise<ProductCard[]> {
  const ids = products.map((p) => p._id);
  const [prices, stock, locations, brands] = await Promise.all([
    resolvePrices(storeId, ids),
    resolveStock(storeId, ids),
    resolveLocations(storeId, ids),
    resolveBrands(products.map((p) => p.brandId)),
  ]);

  return products.map((p) => {
    const price = prices.get(p._id);
    const selling = (price?.sellingPrice ?? p.mrp) as Paise;
    const img = p.images.find((i) => i.isPrimary) ?? p.images[0];
    return {
      id: p._id,
      gtin: p.gtin,
      sku: p.sku,
      name: p.name,
      brand: p.brandId ? brands.get(p.brandId) ?? null : null,
      categoryId: p.categoryId,
      imageUrl: img?.url ?? null,
      imageAlt: img?.alt ?? p.name,
      netQuantityLabel: quantityLabel(p),
      unitOfMeasure: p.unitOfMeasure,
      dietaryMark: p.dietaryMark ?? null,
      gstSlab: p.gstSlab,
      mrp: p.mrp,
      price: selling,
      discountPct: p.mrp > 0 ? Math.max(0, Math.round(((p.mrp - selling) / p.mrp) * 100)) : 0,
      priceSince: price?.effectiveFrom ?? null,
      stock: stockStateOf(stock.get(p._id)),
      location: locations.get(p._id) ?? null,
      isPerishable: p.isPerishable,
      soldByWeight: p.soldByWeight,
    };
  });
}

// ---------------------------------------------------------------------------
// Lookups
// ---------------------------------------------------------------------------

const LIVE: Filter<Product> = { isActive: true, archivedAt: null };

/**
 * Resolve anything a scanner can produce — EAN/UPC, an alternate barcode, an
 * in-store weighed label, or a typed SKU — to a product.
 */
export async function findProductByCode(code: string, session?: ClientSession): Promise<{
  product: Product;
  embedded?: { weightG?: number; pricePaise?: number };
} | null> {
  const products = await col<Product>("products");
  const opts = session ? { session } : {};
  const kind = classifyScanInput(code);

  if (kind.kind === "sku") {
    const p = await products.findOne({ ...LIVE, sku: kind.value }, opts);
    return p ? { product: p } : null;
  }

  if (kind.kind === "in_store") {
    const parsed = parseBarcode(kind.value);
    // Weighed label: look the PLU up as an in-store product code.
    const p = await products.findOne({ ...LIVE, "attributes.plu": parsed.embedded?.plu }, opts);
    return p ? { product: p, ...(parsed.embedded ? { embedded: parsed.embedded } : {}) } : null;
  }

  if (kind.kind === "gtin") {
    const p = await products.findOne({ ...LIVE, $or: [{ gtin: kind.value }, { altBarcodes: kind.value }] }, opts);
    if (p) return { product: p };
    // EAN-13 with a leading zero may have been stored as a 12-digit UPC.
    if (kind.value.startsWith("0")) {
      const alt = await products.findOne({ ...LIVE, gtin: kind.value.slice(1) }, opts);
      if (alt) return { product: alt };
    }
  }
  return null;
}

export async function getCardByCode(storeId: string, code: string): Promise<ProductCard | null> {
  const found = await findProductByCode(code);
  if (!found) return null;
  const [card] = await toCards(storeId, [found.product]);
  return card ?? null;
}

export interface SearchOptions {
  limit?: number;
  categoryId?: string;
  inStockOnly?: boolean;
  dietary?: Product["dietaryMark"];
  /** Logged to `search_query_log` for the "searched but not found" report. */
  log?: { deviceId: string; customerId?: string | null };
}

const normalise = (q: string) =>
  q
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Product search, two-tier:
 *
 *  1. `$text` with weighted fields, ranked by `textScore` — handles whole
 *     words, stemming ("biscuits" finds "biscuit") and multi-word queries.
 *  2. If that is thin, an anchored-per-word regex — handles the type-ahead
 *     case `$text` cannot, where the shopper has typed "amu" and not yet
 *     finished the word.
 *
 * A barcode typed into the search box short-circuits to an exact lookup.
 */
export async function searchProducts(storeId: string, rawQuery: string, opts: SearchOptions = {}): Promise<ProductCard[]> {
  const limit = Math.min(Math.max(opts.limit ?? 24, 1), 60);
  const q = normalise(rawQuery);
  if (q.length === 0) return [];

  if (/^\d{8,14}$/.test(q)) {
    const card = await getCardByCode(storeId, q);
    const out = card ? [card] : [];
    await logSearch(storeId, rawQuery, q, out.length, opts.log);
    return out;
  }

  const products = await col<Product>("products");
  const extra: Filter<Product> = { ...LIVE };
  if (opts.categoryId) extra.categoryId = opts.categoryId;
  if (opts.dietary) extra.dietaryMark = opts.dietary;

  let rows: Product[] = [];
  if (q.length >= 3) {
    rows = await products
      .find({ ...extra, $text: { $search: q } }, { projection: { score: { $meta: "textScore" } } })
      .sort({ score: { $meta: "textScore" } })
      .limit(limit)
      .toArray();
  }

  if (rows.length < Math.min(6, limit)) {
    const words = q.split(" ").filter(Boolean).slice(0, 5);
    const prefix = await products
      .find({
        ...extra,
        _id: { $nin: rows.map((r) => r._id) },
        $and: words.map((w) => ({
          $or: [{ name: { $regex: `\\b${escapeRegex(w)}`, $options: "i" } }, { searchKeywords: { $regex: `^${escapeRegex(w)}`, $options: "i" } }],
        })),
      })
      .limit(limit - rows.length)
      .toArray();
    rows = rows.concat(prefix);
  }

  let cards = await toCards(storeId, rows);
  if (opts.inStockOnly) cards = cards.filter((c) => c.stock.state !== "out_of_stock");
  // In-stock first: never make a shopper walk to an empty shelf.
  cards.sort((a, b) => Number(a.stock.state === "out_of_stock") - Number(b.stock.state === "out_of_stock"));

  await logSearch(storeId, rawQuery, q, cards.length, opts.log);
  return cards;
}

async function logSearch(
  storeId: string,
  query: string,
  normalizedQuery: string,
  resultCount: number,
  log?: SearchOptions["log"],
) {
  if (!log) return;
  try {
    const logs = await col("searchQueryLog");
    await logs.insertOne({
      _id: ulid(),
      storeId,
      customerId: log.customerId ?? null,
      deviceId: log.deviceId,
      query: query.slice(0, 200),
      normalizedQuery: normalizedQuery.slice(0, 200),
      resultCount,
      clickedProductId: null,
      addedToCart: false,
      searchedAt: new Date(),
    });
  } catch {
    // Analytics must never break search.
  }
}

export interface ProductDetail extends ProductCard {
  description: string | null;
  ingredients: string | null;
  allergens: string[];
  nutrition: Product["nutrition"];
  categoryPath: Array<{ id: string; name: string; slug: string }>;
  storageInstruction: string | null;
  /** Last 60 days of price changes, for the "price history" sparkline. */
  priceHistory: Array<{ price: Paise; from: Date; reason: ProductPrice["reason"] }>;
  similar: ProductCard[];
  attribution: { source: string; url: string } | null;
  nearestExpiry: Date | null;
}

export async function getProductDetail(storeId: string, productId: string): Promise<ProductDetail | null> {
  const products = await col<Product>("products");
  const product = await products.findOne({ _id: productId, ...LIVE });
  if (!product) return null;

  const [cards, categories, prices, batches] = await Promise.all([
    toCards(storeId, [product]),
    col<Category>("categories"),
    col<ProductPrice>("productPrices"),
    col("batches"),
  ]);
  const card = cards[0]!;

  const category = await categories.findOne({ _id: product.categoryId });
  const crumbs: ProductDetail["categoryPath"] = [];
  if (category) {
    const slugs = category.path.split("/").filter(Boolean);
    const chain = await categories.find({ slug: { $in: slugs } }).toArray();
    for (const s of slugs) {
      const c = chain.find((x) => x.slug === s);
      if (c) crumbs.push({ id: c._id, name: c.name, slug: c.slug });
    }
  }

  const since = new Date(Date.now() - 60 * 86_400_000);
  const history = await prices
    .find({ productId, storeId: { $in: [storeId, null] }, effectiveFrom: { $gte: since } })
    .sort({ effectiveFrom: 1 })
    .limit(60)
    .toArray();

  const nextBatch = await batches.findOne(
    // Only sellable lots: an expired lot is a write-off, not "the freshest on the shelf".
    { storeId, productId, status: "active", quantityRemaining: { $gt: 0 }, expiryDate: { $gte: new Date() } },
    { sort: { expiryDate: 1 }, projection: { expiryDate: 1 } },
  );

  const similarRows = await products
    .find({ ...LIVE, categoryId: product.categoryId, _id: { $ne: productId } })
    .limit(8)
    .toArray();
  const similar = (await toCards(storeId, similarRows)).filter((c) => c.stock.state !== "out_of_stock").slice(0, 6);

  const enrichedFromOff = product.enrichment?.source === "open_food_facts" && product.gtin;

  return {
    ...card,
    description: product.description ?? null,
    ingredients: product.ingredients ?? null,
    allergens: product.allergens ?? [],
    nutrition: product.nutrition ?? null,
    categoryPath: crumbs,
    storageInstruction: product.storageInstruction ?? null,
    priceHistory: history.map((h) => ({ price: h.sellingPrice, from: h.effectiveFrom, reason: h.reason })),
    similar,
    attribution: enrichedFromOff
      ? { source: "Open Food Facts", url: `https://world.openfoodfacts.org/product/${product.gtin}` }
      : null,
    nearestExpiry: (nextBatch?.expiryDate as Date | undefined) ?? null,
  };
}

export async function listCategories(): Promise<Array<Category & { productCount: number }>> {
  const categories = await col<Category>("categories");
  return categories
    .aggregate<Category & { productCount: number }>([
      { $match: { isActive: true, archivedAt: null } },
      {
        $lookup: {
          from: "products",
          let: { cid: "$_id" },
          pipeline: [{ $match: { $expr: { $eq: ["$categoryId", "$$cid"] }, isActive: true, archivedAt: null } }, { $count: "n" }],
          as: "counts",
        },
      },
      { $addFields: { productCount: { $ifNull: [{ $first: "$counts.n" }, 0] } } },
      { $project: { counts: 0 } },
      { $sort: { path: 1 } },
    ])
    .toArray();
}

/** Every product in a category subtree, via the materialised path prefix. */
export async function browseCategory(storeId: string, slug: string, limit = 60): Promise<{ category: Category; products: ProductCard[] } | null> {
  const categories = await col<Category>("categories");
  const category = await categories.findOne({ slug });
  if (!category) return null;
  const subtree = await categories
    .find({ path: { $regex: `^${escapeRegex(category.path)}(/|$)` } }, { projection: { _id: 1 } })
    .toArray();
  const products = await col<Product>("products");
  const rows = await products
    .find({ ...LIVE, categoryId: { $in: subtree.map((c) => c._id) } })
    .sort({ name: 1 })
    .limit(limit)
    .toArray();
  const cards = await toCards(storeId, rows);
  cards.sort((a, b) => Number(a.stock.state === "out_of_stock") - Number(b.stock.state === "out_of_stock"));
  return { category, products: cards };
}

// ---------------------------------------------------------------------------
// Store directory: "what is in each aisle?"
// ---------------------------------------------------------------------------

export interface AisleSummary {
  code: string;
  name: string;
  sequence: number;
  productCount: number;
  /** The aisle's biggest categories, largest first — "Milk, Curd, Butter". */
  categories: string[];
}

/**
 * One row per aisle with how many live products sit there and what kinds.
 * A single pipeline: planograms → shelves → products, grouped twice (by
 * aisle+category, then by aisle) so the category ranking happens in the DB.
 */
export async function aisleDirectory(storeId: string): Promise<AisleSummary[]> {
  const [planograms, aisles, categories] = await Promise.all([col<Planogram>("planograms"), col<Aisle>("aisles"), col<Category>("categories")]);
  const [rows, aisleRows] = await Promise.all([
    planograms
      .aggregate<{ _id: string; productCount: number; cats: Array<{ id: string; n: number }> }>([
        { $match: { storeId, isPrimaryLocation: true } },
        { $lookup: { from: "shelves", localField: "shelfId", foreignField: "_id", as: "shelf", pipeline: [{ $project: { aisleId: 1 } }] } },
        { $unwind: "$shelf" },
        {
          $lookup: {
            from: "products",
            localField: "productId",
            foreignField: "_id",
            as: "product",
            pipeline: [{ $match: LIVE }, { $project: { categoryId: 1 } }],
          },
        },
        { $unwind: "$product" },
        { $group: { _id: { aisleId: "$shelf.aisleId", categoryId: "$product.categoryId" }, n: { $sum: 1 } } },
        { $sort: { n: -1 } },
        { $group: { _id: "$_id.aisleId", productCount: { $sum: "$n" }, cats: { $push: { id: "$_id.categoryId", n: "$n" } } } },
      ])
      .toArray(),
    aisles.find({ storeId }).sort({ sequence: 1 }).toArray(),
  ]);
  const catIds = [...new Set(rows.flatMap((r) => r.cats.map((c) => c.id)))];
  const catNames = new Map(
    (await categories.find({ _id: { $in: catIds } }, { projection: { name: 1 } }).toArray()).map((c) => [c._id, c.name]),
  );
  const byAisle = new Map(rows.map((r) => [r._id, r]));
  return aisleRows.map((a) => {
    const r = byAisle.get(a._id);
    return {
      code: a.code,
      name: a.name,
      sequence: a.sequence,
      productCount: r?.productCount ?? 0,
      categories: (r?.cats ?? []).slice(0, 4).map((c) => catNames.get(c.id)).filter((n): n is string => Boolean(n)),
    };
  });
}

export interface AisleShelf {
  shelfCode: string;
  bay: number;
  level: number;
  side: "left" | "right";
  products: ProductCard[];
}

/** Everything in one aisle, shelf by shelf, in walking order (bay, then side, then floor up). */
export async function aisleContents(storeId: string, aisleCode: string): Promise<{ aisle: { code: string; name: string }; shelves: AisleShelf[] } | null> {
  const [aisles, shelves, planograms, products] = await Promise.all([col<Aisle>("aisles"), col<Shelf>("shelves"), col<Planogram>("planograms"), col<Product>("products")]);
  const aisle = await aisles.findOne({ storeId, code: aisleCode.toUpperCase() });
  if (!aisle) return null;
  const shelfRows = await shelves.find({ storeId, aisleId: aisle._id }).sort({ bay: 1, side: 1, level: 1 }).toArray();
  const placements = await planograms
    .find({ storeId, isPrimaryLocation: true, shelfId: { $in: shelfRows.map((s) => s._id) } }, { projection: { productId: 1, shelfId: 1 } })
    .toArray();
  const live = await products.find({ ...LIVE, _id: { $in: placements.map((p) => p.productId) } }).toArray();
  const cards = new Map((await toCards(storeId, live)).map((c) => [c.id, c]));
  const out: AisleShelf[] = [];
  for (const s of shelfRows) {
    const here = placements
      .filter((p) => p.shelfId === s._id)
      .map((p) => cards.get(p.productId))
      .filter((c): c is ProductCard => Boolean(c))
      .sort((a, b) => a.name.localeCompare(b.name));
    if (here.length > 0) out.push({ shelfCode: s.code, bay: s.bay, level: s.level, side: s.side, products: here });
  }
  return { aisle: { code: aisle.code, name: aisle.name }, shelves: out };
}
