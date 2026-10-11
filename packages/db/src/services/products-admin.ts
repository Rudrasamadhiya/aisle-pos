/**
 * Catalogue administration
 * ========================
 *
 * Price changes are the interesting part. A price is never edited in place:
 * the current row is closed (`effectiveTo = now`) and a new row opened, in one
 * transaction. The partial unique index `uq_open_price` guarantees there is
 * at most one open row per product per store, so two managers editing the
 * same price at once cannot leave the product with two "current" prices —
 * the second commit fails instead.
 */
import {
  formatSku,
  lookupBarcode,
  normalizeGtin,
  isValidGtin,
  paise,
  ulid,
  ENRICHMENT_REVIEW_THRESHOLD,
  type Brand,
  type Category,
  type EnrichedProduct,
  type EnrichmentCacheEntry,
  type Inventory,
  type Paise,
  type Product,
  type ProductPrice,
  type GstSlab,
} from "@aisle/core";
import { col, nextSequence, withTransaction } from "../client";
import { DomainError, conflict, invalid, isDuplicateKey, notFound } from "../errors";
import { audit } from "./audit";

// ---------------------------------------------------------------------------
// Pricing
// ---------------------------------------------------------------------------

export async function changePrice(input: {
  productId: string;
  storeId: string | null;
  sellingPrice: number;
  costPrice?: number;
  reason: ProductPrice["reason"];
  changedBy: string;
  note?: string;
  /** Schedule for later (e.g. a weekend promotion). Defaults to now. */
  effectiveFrom?: Date;
}): Promise<ProductPrice> {
  if (!Number.isInteger(input.sellingPrice) || input.sellingPrice <= 0) throw invalid("Price must be a positive amount in paise");

  try {
    return await withTransaction(async (session) => {
      const products = await col<Product>("products");
      const product = await products.findOne({ _id: input.productId }, { session });
      if (!product) throw notFound("Product");
      if (input.sellingPrice > product.mrp) {
        throw new DomainError("price_above_mrp", `Selling price cannot exceed the MRP of ₹${(product.mrp / 100).toFixed(2)}`, 422);
      }

      const prices = await col<ProductPrice>("productPrices");
      const now = new Date();
      const from = input.effectiveFrom && input.effectiveFrom > now ? input.effectiveFrom : now;
      const current = await prices.findOne({ productId: product._id, storeId: input.storeId, effectiveTo: null }, { session });

      if (current && current.sellingPrice === input.sellingPrice && (input.costPrice === undefined || current.costPrice === input.costPrice)) {
        return current; // no-op: do not write a meaningless history row
      }
      if (current) {
        await prices.updateOne({ _id: current._id, effectiveTo: null }, { $set: { effectiveTo: from, updatedAt: now } }, { session });
      }

      const row: ProductPrice = {
        _id: ulid(),
        productId: product._id,
        storeId: input.storeId,
        sellingPrice: paise(input.sellingPrice),
        ...(input.costPrice !== undefined ? { costPrice: paise(input.costPrice) } : current?.costPrice !== undefined ? { costPrice: current.costPrice } : {}),
        mrp: product.mrp,
        effectiveFrom: from,
        effectiveTo: null,
        reason: input.reason,
        changedBy: input.changedBy,
        ...(input.note ? { note: input.note.slice(0, 200) } : {}),
        createdAt: now,
        updatedAt: now,
      };
      await prices.insertOne(row, { session });
      await audit(
        {
          storeId: input.storeId,
          actorId: input.changedBy,
          actorRole: "manager",
          action: "product.price.update",
          entityType: "product",
          entityId: product._id,
          before: current ? { sellingPrice: current.sellingPrice } : null,
          after: { sellingPrice: row.sellingPrice, reason: input.reason },
        },
        session,
      );
      return row;
    });
  } catch (e) {
    if (isDuplicateKey(e)) throw conflict("price_race", "Someone else changed this price at the same moment. Refresh and try again.");
    throw e;
  }
}

// ---------------------------------------------------------------------------
// Barcode enrichment with a TTL cache
// ---------------------------------------------------------------------------

export async function enrichBarcode(code: string, opts: { force?: boolean } = {}): Promise<{ status: "found" | "not_found" | "error"; product?: EnrichedProduct; cached: boolean; message?: string }> {
  const gtin = normalizeGtin(code);
  if (!isValidGtin(gtin)) throw invalid("That is not a valid barcode — the check digit does not match. Rescan it.");

  const cache = await col<EnrichmentCacheEntry>("enrichmentCache");
  if (!opts.force) {
    const hit = await cache.findOne({ _id: gtin });
    if (hit && hit.status !== "error") {
      return hit.status === "found"
        ? { status: "found", product: hit.payload as unknown as EnrichedProduct, cached: true }
        : { status: "not_found", cached: true };
    }
  }

  const result = await lookupBarcode(gtin, {
    baseUrl: process.env.OPEN_FOOD_FACTS_BASE ?? "https://world.openfoodfacts.org",
    userAgent: process.env.OPEN_FOOD_FACTS_USER_AGENT ?? "AislePOS/1.0",
  });

  const ttlHours = Number(process.env.ENRICHMENT_CACHE_TTL_HOURS ?? 720);
  const now = new Date();
  // Cache misses too (shorter), so a bad barcode does not hammer the API.
  const expiresAt = new Date(now.getTime() + (result.status === "found" ? ttlHours : result.status === "not_found" ? 72 : 1) * 3_600_000);
  await cache.updateOne(
    { _id: gtin },
    {
      $set: {
        status: result.status,
        source: "open_food_facts",
        payload: result.status === "found" ? (result.product as unknown as Record<string, unknown>) : {},
        fetchedAt: now,
        expiresAt,
      },
    },
    { upsert: true },
  );

  if (result.status === "found") return { status: "found", product: result.product, cached: false };
  if (result.status === "not_found") return { status: "not_found", cached: false };
  return { status: "error", cached: false, message: result.message };
}

// ---------------------------------------------------------------------------
// Create / update
// ---------------------------------------------------------------------------

export interface ProductInput {
  gtin?: string | null;
  name: string;
  shortName?: string;
  description?: string;
  brandName?: string | null;
  categoryId: string;
  unitOfMeasure: Product["unitOfMeasure"];
  netQuantity?: number | null;
  netQuantityUnit?: Product["netQuantityUnit"] | null;
  gstSlab: GstSlab;
  hsnCode?: string;
  mrp: number;
  sellingPrice: number;
  costPrice?: number;
  imageUrl?: string | null;
  ingredients?: string;
  allergens?: string[];
  dietaryMark?: Product["dietaryMark"] | null;
  nutrition?: Product["nutrition"];
  isPerishable?: boolean;
  shelfLifeDays?: number;
  soldByWeight?: boolean;
  searchKeywords?: string[];
  enrichment?: { confidence: number; fieldsFromSource: string[] } | null;
  /** Optional opening stock, recorded as a receipt in the ledger. */
  openingStock?: number;
}

async function upsertBrand(name: string | null | undefined): Promise<string | null> {
  if (!name?.trim()) return null;
  const brands = await col<Brand>("brands");
  const slug = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "brand";
  const now = new Date();
  const res = await brands.findOneAndUpdate(
    { slug },
    { $setOnInsert: { _id: ulid(), slug, name: name.trim(), createdAt: now, updatedAt: now } },
    { upsert: true, returnDocument: "after" },
  );
  return res?._id ?? null;
}

/**
 * Next SKU number from ONE store-wide counter. On first use it initialises
 * itself from the highest SKU already in the catalogue, so numbers never
 * collide with seeded or imported products.
 */
async function nextSkuNumber(session: import("mongodb").ClientSession): Promise<number> {
  const counters = await col<{ _id: string; value: number; updatedAt: Date }>("counters");
  const existing = await counters.findOne({ _id: "sku:global" }, { session });
  if (!existing) {
    const products = await col<Product>("products");
    const [top] = await products
      .aggregate<{ max: number }>(
        [{ $project: { n: { $toInt: { $arrayElemAt: [{ $split: ["$sku", "-"] }, 2] } } } }, { $group: { _id: null, max: { $max: "$n" } } }],
        { session },
      )
      .toArray();
    await counters.updateOne({ _id: "sku:global" }, { $setOnInsert: { value: top?.max ?? 0, updatedAt: new Date() } }, { upsert: true, session });
  }
  return nextSequence("sku:global", session);
}

export async function createProduct(input: ProductInput, ctx: { actorId: string; storeId: string }): Promise<Product> {
  if (input.sellingPrice > input.mrp) throw invalid("Selling price cannot exceed MRP");
  const gtin = input.gtin ? normalizeGtin(input.gtin) : null;
  if (gtin && !isValidGtin(gtin)) throw invalid("Barcode check digit is invalid");

  const categories = await col<Category>("categories");
  const category = await categories.findOne({ _id: input.categoryId });
  if (!category) throw notFound("Category");
  const brandId = await upsertBrand(input.brandName);

  try {
    return await withTransaction(async (session) => {
      const products = await col<Product>("products");
      const seq = await nextSkuNumber(session);
      const now = new Date();
      const product: Product = {
        _id: ulid(),
        gtin,
        sku: formatSku(category.slug.replace(/-/g, "").slice(0, 4), seq),
        name: input.name.trim(),
        ...(input.shortName ? { shortName: input.shortName.slice(0, 40) } : {}),
        ...(input.description ? { description: input.description } : {}),
        brandId,
        categoryId: category._id,
        unitOfMeasure: input.unitOfMeasure,
        ...(input.netQuantity ? { netQuantity: input.netQuantity } : {}),
        ...(input.netQuantityUnit ? { netQuantityUnit: input.netQuantityUnit } : {}),
        gstSlab: input.gstSlab,
        ...(input.hsnCode ? { hsnCode: input.hsnCode } : {}),
        mrp: paise(input.mrp),
        images: input.imageUrl ? [{ url: input.imageUrl, alt: input.name.trim(), isPrimary: true, source: input.enrichment ? "open_food_facts" : "manual" }] : [],
        nutrition: input.nutrition ?? null,
        ...(input.ingredients ? { ingredients: input.ingredients } : {}),
        ...(input.allergens?.length ? { allergens: input.allergens } : {}),
        ...(input.dietaryMark ? { dietaryMark: input.dietaryMark } : {}),
        isPerishable: input.isPerishable ?? false,
        ...(input.shelfLifeDays ? { shelfLifeDays: input.shelfLifeDays } : {}),
        soldByWeight: input.soldByWeight ?? false,
        searchKeywords: input.searchKeywords ?? [],
        searchText: [input.name, input.brandName, category.name, input.description].filter(Boolean).join(" "),
        enrichment: input.enrichment
          ? { source: "open_food_facts", fetchedAt: now, confidence: input.enrichment.confidence, fieldsFromSource: input.enrichment.fieldsFromSource }
          : null,
        isActive: true,
        archivedAt: null,
        createdAt: now,
        updatedAt: now,
      };
      await products.insertOne(product, { session });

      const prices = await col<ProductPrice>("productPrices");
      await prices.insertOne(
        {
          _id: ulid(),
          productId: product._id,
          storeId: null,
          sellingPrice: paise(input.sellingPrice),
          ...(input.costPrice ? { costPrice: paise(input.costPrice) } : {}),
          mrp: product.mrp,
          effectiveFrom: now,
          effectiveTo: null,
          reason: "initial",
          changedBy: ctx.actorId,
          createdAt: now,
          updatedAt: now,
        },
        { session },
      );

      const inventory = await col<Inventory>("inventory");
      const opening = Math.max(0, input.openingStock ?? 0);
      await inventory.insertOne(
        {
          _id: ulid(),
          storeId: ctx.storeId,
          productId: product._id,
          onHand: opening,
          reserved: 0,
          reorderLevel: 10,
          reorderQuantity: 48,
          safetyStock: 4,
          ...(input.costPrice ? { avgCostPrice: paise(input.costPrice) } : {}),
          createdAt: now,
          updatedAt: now,
        },
        { session },
      );
      if (opening > 0) {
        const ledger = await col("stockLedger");
        await ledger.insertOne(
          { _id: ulid(), storeId: ctx.storeId, productId: product._id, batchId: null, type: "adjustment", quantityDelta: opening, balanceAfter: opening, referenceType: "adjustment", referenceId: product._id, reason: "Opening stock", performedBy: ctx.actorId, occurredAt: now },
          { session },
        );
      }

      // Shelf placement: put the new product beside its category siblings, so
      // "where is it?" works from day one. A manager can move it later.
      const planograms = await col("planograms");
      const siblingIds = (await products.find({ categoryId: category._id, _id: { $ne: product._id } }, { session, projection: { _id: 1 } }).limit(50).toArray()).map((p) => p._id);
      const sibling = await planograms.findOne({ storeId: ctx.storeId, productId: { $in: siblingIds }, isPrimaryLocation: true }, { session });
      if (sibling) {
        await planograms.insertOne(
          { _id: ulid(), storeId: ctx.storeId, productId: product._id, shelfId: sibling.shelfId, facings: 2, isPrimaryLocation: true, assignedAt: now, assignedBy: ctx.actorId, createdAt: now, updatedAt: now },
          { session },
        );
      }

      await audit({ storeId: ctx.storeId, actorId: ctx.actorId, actorRole: "manager", action: "product.create", entityType: "product", entityId: product._id, after: { name: product.name, gtin, sku: product.sku } }, session);
      return product;
    });
  } catch (e) {
    if (isDuplicateKey(e)) {
      const key = Object.keys((e as { keyValue?: Record<string, unknown> }).keyValue ?? {})[0];
      if (key === "sku") throw conflict("sku_clash", "Could not allocate a unique SKU. Try again.");
      throw conflict("duplicate_barcode", "A product with this barcode already exists.");
    }
    throw e;
  }
}

export async function updateProduct(productId: string, patch: Partial<Omit<ProductInput, "mrp" | "sellingPrice" | "costPrice" | "openingStock">> & { mrp?: number; isActive?: boolean }, ctx: { actorId: string; storeId: string }): Promise<Product> {
  const products = await col<Product>("products");
  const before = await products.findOne({ _id: productId });
  if (!before) throw notFound("Product");

  const $set: Record<string, unknown> = { updatedAt: new Date() };
  const allowed = ["name", "shortName", "description", "categoryId", "unitOfMeasure", "netQuantity", "netQuantityUnit", "gstSlab", "hsnCode", "ingredients", "allergens", "dietaryMark", "nutrition", "isPerishable", "shelfLifeDays", "soldByWeight", "searchKeywords", "isActive"] as const;
  for (const k of allowed) if (patch[k] !== undefined) $set[k] = patch[k];
  if (patch.brandName !== undefined) $set.brandId = await upsertBrand(patch.brandName);
  if (patch.mrp !== undefined) {
    if (!Number.isInteger(patch.mrp) || patch.mrp <= 0) throw invalid("MRP must be a positive amount in paise");
    $set.mrp = paise(patch.mrp);
  }
  if (patch.imageUrl) $set.images = [{ url: patch.imageUrl, alt: (patch.name ?? before.name).trim(), isPrimary: true, source: "manual" }];
  if (patch.gtin !== undefined) {
    const g = patch.gtin ? normalizeGtin(patch.gtin) : null;
    if (g && !isValidGtin(g)) throw invalid("Barcode check digit is invalid");
    $set.gtin = g;
  }
  // Manual edits win over enrichment: drop edited fields from the source list,
  // so a later re-import does not silently overwrite a manager's correction.
  if (before.enrichment) {
    $set["enrichment.fieldsFromSource"] = before.enrichment.fieldsFromSource.filter((f) => !(f in patch));
  }

  try {
    const after = await products.findOneAndUpdate({ _id: productId }, { $set }, { returnDocument: "after" });
    const changed = Object.keys($set).filter((k) => k !== "updatedAt");
    await audit({
      storeId: ctx.storeId,
      actorId: ctx.actorId,
      actorRole: "manager",
      action: "product.update",
      entityType: "product",
      entityId: productId,
      before: Object.fromEntries(changed.map((k) => [k, (before as unknown as Record<string, unknown>)[k]])),
      after: Object.fromEntries(changed.map((k) => [k, $set[k]])),
    });
    return after!;
  } catch (e) {
    if (isDuplicateKey(e)) throw conflict("duplicate_barcode", "Another product already uses this barcode.");
    throw e;
  }
}

/** Soft delete. Sales history keeps pointing at the product; the barcode is freed. */
export async function archiveProduct(productId: string, ctx: { actorId: string; storeId: string }) {
  const products = await col<Product>("products");
  const res = await products.findOneAndUpdate(
    { _id: productId, archivedAt: null },
    { $set: { archivedAt: new Date(), archivedBy: ctx.actorId, isActive: false, updatedAt: new Date() } },
    { returnDocument: "after" },
  );
  if (!res) throw notFound("Product");
  await audit({ storeId: ctx.storeId, actorId: ctx.actorId, actorRole: "manager", action: "product.archive", entityType: "product", entityId: productId, after: { archivedAt: res.archivedAt } });
  return res;
}

/** Paged catalogue list for the admin table, with live price and stock. */
export async function listProductsAdmin(storeId: string, opts: { q?: string; categoryId?: string; page?: number; pageSize?: number; includeArchived?: boolean } = {}) {
  const products = await col<Product>("products");
  const pageSize = Math.min(opts.pageSize ?? 25, 100);
  const page = Math.max(opts.page ?? 1, 1);
  const filter: Record<string, unknown> = opts.includeArchived ? {} : { archivedAt: null };
  if (opts.categoryId) filter.categoryId = opts.categoryId;
  if (opts.q?.trim()) {
    const q = opts.q.trim();
    const esc = q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    filter.$or = [{ name: { $regex: esc, $options: "i" } }, { gtin: q }, { sku: q.toUpperCase() }];
  }

  const [rows, total] = await Promise.all([
    products
      .aggregate([
        { $match: filter },
        { $sort: { name: 1 } },
        { $skip: (page - 1) * pageSize },
        { $limit: pageSize },
        {
          $lookup: {
            from: "product_prices",
            let: { pid: "$_id" },
            pipeline: [
              { $match: { $expr: { $eq: ["$productId", "$$pid"] }, effectiveTo: null, storeId: { $in: [storeId, null] } } },
              { $sort: { storeId: -1 } },
              { $limit: 1 },
            ],
            as: "price",
          },
        },
        { $lookup: { from: "inventory", let: { pid: "$_id" }, pipeline: [{ $match: { $expr: { $and: [{ $eq: ["$productId", "$$pid"] }, { $eq: ["$storeId", storeId] }] } } }], as: "inv" } },
        { $lookup: { from: "categories", localField: "categoryId", foreignField: "_id", as: "cat", pipeline: [{ $project: { name: 1 } }] } },
        { $lookup: { from: "brands", localField: "brandId", foreignField: "_id", as: "brand", pipeline: [{ $project: { name: 1 } }] } },
        {
          $project: {
            gtin: 1,
            sku: 1,
            name: 1,
            mrp: 1,
            gstSlab: 1,
            isActive: 1,
            archivedAt: 1,
            isPerishable: 1,
            imageUrl: { $first: "$images.url" },
            sellingPrice: { $first: "$price.sellingPrice" },
            costPrice: { $first: "$price.costPrice" },
            onHand: { $ifNull: [{ $first: "$inv.onHand" }, 0] },
            reorderLevel: { $first: "$inv.reorderLevel" },
            category: { $first: "$cat.name" },
            brand: { $first: "$brand.name" },
            enrichmentConfidence: "$enrichment.confidence",
          },
        },
      ])
      .toArray(),
    products.countDocuments(filter),
  ]);
  return { rows, total, page, pageSize, pages: Math.ceil(total / pageSize) };
}

export { ENRICHMENT_REVIEW_THRESHOLD };
export type { Paise };
