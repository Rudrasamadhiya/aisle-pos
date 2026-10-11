/**
 * New-product requests and the manager's approval queue
 * =====================================================
 *
 *   cashier / clerk scans an unknown barcode
 *        -> previewBarcode()      looks it up in Open Food Facts (cached)
 *        -> submitProductRequest() queues it with the fetched details
 *   manager opens "Verify new products"
 *        -> approveProductRequest() edits price/category/stock and publishes
 *        -> or rejectProductRequest() with a reason the cashier can see
 *
 * Managers and owners skip the queue: they ARE the verifiers, so their
 * "Add product" publishes directly (see createProduct()).
 */
import { can, isValidGtin, normalizeGtin, paise, sanitiseNutrition, ulid, type Category, type GstSlab, type Product, type ProductRequest, type StaffRole } from "@aisle/core";
import { col } from "../client";
import { DomainError, conflict, forbidden, invalid, isDuplicateKey, notFound } from "../errors";
import { audit } from "./audit";
import { toCards, type ProductCard } from "./catalog";
import { createProduct, enrichBarcode, type ProductInput } from "./products-admin";

/** Category routing: keywords found in Open Food Facts tags or the name. */
const CATEGORY_HINTS: Record<string, { words: string[]; gst: GstSlab; hsn: string }> = {
  milk: { words: ["milk", "buttermilk", "doodh"], gst: "GST_0", hsn: "0401" },
  "butter-ghee": { words: ["butter", "ghee"], gst: "GST_12", hsn: "0405" },
  "cheese-paneer": { words: ["cheese", "paneer", "cheeses"], gst: "GST_12", hsn: "0406" },
  "curd-yogurt": { words: ["yogurt", "yoghurt", "curd", "dahi", "lassi"], gst: "GST_0", hsn: "0403" },
  biscuits: { words: ["biscuit", "cookie", "cracker"], gst: "GST_18", hsn: "1905" },
  chips: { words: ["chips", "crisps", "wafer"], gst: "GST_12", hsn: "2005" },
  namkeen: { words: ["namkeen", "bhujia", "mixture", "salty-snack", "sev"], gst: "GST_12", hsn: "2106" },
  chocolates: { words: ["chocolate", "cocoa", "candy", "confectioner"], gst: "GST_18", hsn: "1806" },
  cereals: { words: ["cereal", "cornflakes", "muesli", "oats", "granola"], gst: "GST_18", hsn: "1904" },
  spreads: { words: ["jam", "honey", "spread", "peanut-butter", "marmalade"], gst: "GST_12", hsn: "2007" },
  tea: { words: ["tea", "chai"], gst: "GST_5", hsn: "0902" },
  coffee: { words: ["coffee"], gst: "GST_18", hsn: "2101" },
  juices: { words: ["juice", "nectar"], gst: "GST_12", hsn: "2009" },
  "soft-drinks": { words: ["soda", "cola", "carbonated", "soft-drink", "energy-drink", "lemonade"], gst: "GST_28", hsn: "2202" },
  "instant-food": { words: ["noodle", "instant", "ready-to-cook", "soup"], gst: "GST_18", hsn: "1902" },
  "atta-flours": { words: ["flour", "atta", "besan", "maida", "suji"], gst: "GST_5", hsn: "1101" },
  rice: { words: ["rice", "poha", "basmati"], gst: "GST_5", hsn: "1006" },
  oils: { words: ["oil"], gst: "GST_5", hsn: "1512" },
  masala: { words: ["spice", "masala", "salt", "condiment", "seasoning"], gst: "GST_5", hsn: "0910" },
  sauces: { words: ["sauce", "ketchup", "mayonnaise", "chutney", "dressing"], gst: "GST_12", hsn: "2103" },
  pasta: { words: ["pasta", "macaroni", "spaghetti", "penne"], gst: "GST_18", hsn: "1902" },
  "ice-cream": { words: ["ice-cream", "icecream", "frozen-dessert", "kulfi"], gst: "GST_18", hsn: "2105" },
  "oral-care": { words: ["toothpaste", "tooth", "oral", "mouthwash"], gst: "GST_18", hsn: "3306" },
  bath: { words: ["soap", "body-wash", "shower", "handwash"], gst: "GST_18", hsn: "3401" },
  hair: { words: ["shampoo", "hair", "conditioner"], gst: "GST_18", hsn: "3305" },
};

async function leafCategories(): Promise<Category[]> {
  const cats = await col<Category>("categories");
  return cats.find({ depth: { $gte: 1 }, isActive: true }).sort({ displayOrder: 1 }).toArray();
}

/** Best-guess category, GST slab and HSN for a fetched product. Always reviewed by a manager. */
export async function suggestClassification(name: string, sourceCategories: string[] = []) {
  // The product's own name is far more reliable than crowd-sourced tags:
  // "Amul Butter" is tagged "milk-fats", which must not make it milk.
  const nameText = name.toLowerCase();
  const tagText = sourceCategories.join(" ").toLowerCase();
  let best: { slug: string; score: number } | null = null;
  for (const [slug, hint] of Object.entries(CATEGORY_HINTS)) {
    const score = hint.words.reduce((s, w) => s + (nameText.includes(w) ? 3 : 0) + (tagText.includes(w) ? 1 : 0), 0);
    if (score > 0 && (!best || score > best.score)) best = { slug, score };
  }
  if (!best) return { categoryId: null, gstSlab: null, hsnCode: null };
  const cat = (await leafCategories()).find((c) => c.slug === best!.slug);
  const hint = CATEGORY_HINTS[best.slug]!;
  return { categoryId: cat?._id ?? null, gstSlab: hint.gst, hsnCode: hint.hsn };
}

export type BarcodePreview =
  | { status: "exists"; card: ProductCard }
  | { status: "pending"; request: ProductRequest }
  | { status: "found"; draft: ProductRequest["draft"]; confidence: number; fieldsFromSource: string[]; cached: boolean; attribution: string }
  | { status: "not_found"; gtin: string; message: string };

/** What happens if we add this barcode? Already sold, already requested, or fetchable. */
export async function previewBarcode(storeId: string, rawCode: string): Promise<BarcodePreview> {
  const gtin = normalizeGtin(rawCode);
  if (!isValidGtin(gtin)) throw new DomainError("bad_read", "That barcode failed its check digit — rescan or retype it.", 422);

  const products = await col<Product>("products");
  const existing = await products.findOne({ $or: [{ gtin }, { altBarcodes: gtin }], archivedAt: null });
  if (existing) {
    const [card] = await toCards(storeId, [existing]);
    return { status: "exists", card: card! };
  }
  const requests = await col<ProductRequest>("productRequests");
  const pending = await requests.findOne({ storeId, gtin, status: "pending" });
  if (pending) return { status: "pending", request: pending };

  const result = await enrichBarcode(gtin);
  if (result.status !== "found" || !result.product) {
    return {
      status: "not_found",
      gtin,
      message:
        result.status === "error"
          ? "The product database is unreachable right now. You can still enter the details by hand."
          : "This barcode is not in the global product database. Enter the details by hand.",
    };
  }

  const p = result.product;
  const cls = await suggestClassification(p.name, p.sourceCategories);
  return {
    status: "found",
    cached: result.cached,
    confidence: p.confidence,
    fieldsFromSource: p.fieldsFromSource,
    attribution: "Open Food Facts (ODbL)",
    draft: {
      name: p.name,
      brandName: p.brandName ?? null,
      categoryId: cls.categoryId,
      imageUrl: p.imageUrl ?? null,
      netQuantity: p.netQuantity ?? null,
      netQuantityUnit: p.netQuantityUnit ?? null,
      // Category and GST must agree, so the category's rate wins when known.
      gstSlab: cls.gstSlab ?? p.suggestedGstSlab ?? null,
      hsnCode: cls.hsnCode,
      mrp: null,
      sellingPrice: null,
      nutrition: sanitiseNutrition(p.nutrition),
      ingredients: p.ingredients ?? null,
      allergens: p.allergens,
      dietaryMark: p.dietaryMark ?? null,
      sourceCategories: p.sourceCategories.slice(0, 12),
    },
  };
}

export interface RequestActor {
  _id: string;
  name: string;
  roles: StaffRole[];
}

export async function submitProductRequest(input: {
  storeId: string;
  actor: RequestActor;
  gtin: string;
  /** Prices arrive as plain integers from the API and are validated into paise here. */
  draft: Omit<ProductRequest["draft"], "mrp" | "sellingPrice"> & { mrp?: number | null; sellingPrice?: number | null };
  source: ProductRequest["source"];
  confidence?: number | null;
  fieldsFromSource?: string[];
  note?: string;
}): Promise<ProductRequest> {
  if (!can(input.actor, "products.request")) throw forbidden("Your role cannot request products");
  const gtin = normalizeGtin(input.gtin);
  if (!isValidGtin(gtin)) throw invalid("Invalid barcode");
  if (!input.draft.name || input.draft.name.trim().length < 2) throw invalid("Give the product a name");
  if (input.draft.mrp != null && input.draft.sellingPrice != null && input.draft.sellingPrice > input.draft.mrp) {
    throw invalid("Selling price cannot be above MRP");
  }

  const products = await col<Product>("products");
  if (await products.findOne({ gtin, archivedAt: null })) throw conflict("already_exists", "This product is already in the catalogue.");

  const now = new Date();
  const doc: ProductRequest = {
    _id: ulid(),
    storeId: input.storeId,
    gtin,
    status: "pending",
    submittedBy: input.actor._id,
    submittedByName: input.actor.name,
    submittedByRole: input.actor.roles[0]!,
    source: input.source,
    draft: {
      ...input.draft,
      name: input.draft.name.trim().slice(0, 200),
      mrp: input.draft.mrp != null ? paise(input.draft.mrp) : null,
      sellingPrice: input.draft.sellingPrice != null ? paise(input.draft.sellingPrice) : null,
      nutrition: sanitiseNutrition(input.draft.nutrition),
    },
    enrichmentConfidence: input.confidence ?? null,
    fieldsFromSource: input.fieldsFromSource ?? [],
    note: input.note?.slice(0, 300) ?? null,
    reviewedBy: null,
    reviewedAt: null,
    productId: null,
    createdAt: now,
    updatedAt: now,
  };
  const requests = await col<ProductRequest>("productRequests");
  try {
    await requests.insertOne(doc);
  } catch (e) {
    // The partial unique index: someone else already queued this barcode.
    if (isDuplicateKey(e)) throw conflict("already_requested", "Someone has already requested this product. It is waiting for a manager.");
    throw e;
  }
  await audit({ storeId: input.storeId, actorId: input.actor._id, actorRole: input.actor.roles[0]!, action: "product.request.submit", entityType: "product_request", entityId: doc._id, after: { gtin, name: doc.draft.name } });
  return doc;
}

export async function listProductRequests(storeId: string, opts: { status?: ProductRequest["status"]; submittedBy?: string; limit?: number } = {}) {
  const requests = await col<ProductRequest>("productRequests");
  const filter: Record<string, unknown> = { storeId };
  if (opts.status) filter.status = opts.status;
  if (opts.submittedBy) filter.submittedBy = opts.submittedBy;
  // Pending: oldest first (fair queue). History: newest first.
  return requests.find(filter).sort({ createdAt: opts.status === "pending" ? 1 : -1 }).limit(Math.min(opts.limit ?? 100, 300)).toArray();
}

export async function countPendingRequests(storeId: string): Promise<number> {
  const requests = await col<ProductRequest>("productRequests");
  return requests.countDocuments({ storeId, status: "pending" });
}

/**
 * Approve: claim the request atomically (pending -> approved), then create the
 * product. If creation fails, the claim is released so it can be retried.
 * The atomic claim stops two managers approving the same request twice.
 */
export async function approveProductRequest(id: string, reviewer: RequestActor, final: ProductInput & { reviewNote?: string }, storeId: string): Promise<{ request: ProductRequest; product: Product }> {
  if (!can(reviewer, "products.publish")) throw forbidden("Only a manager can approve products");
  const requests = await col<ProductRequest>("productRequests");
  const now = new Date();
  const claimed = await requests.findOneAndUpdate(
    { _id: id, storeId, status: "pending" },
    { $set: { status: "approved", reviewedBy: reviewer._id, reviewedByName: reviewer.name, reviewedAt: now, reviewNote: final.reviewNote ?? null, updatedAt: now } },
    { returnDocument: "after" },
  );
  if (!claimed) {
    const r = await requests.findOne({ _id: id });
    if (!r) throw notFound("Request");
    throw conflict("already_reviewed", `This request was already ${r.status}${r.reviewedByName ? ` by ${r.reviewedByName}` : ""}.`);
  }

  let product: Product;
  try {
    product = await createProduct({ ...final, gtin: claimed.gtin, enrichment: claimed.source === "open_food_facts" ? { confidence: claimed.enrichmentConfidence ?? 0.7, fieldsFromSource: claimed.fieldsFromSource } : null }, { actorId: reviewer._id, storeId });
  } catch (e) {
    await requests.updateOne({ _id: id }, { $set: { status: "pending", reviewedBy: null, reviewedByName: null, reviewedAt: null, updatedAt: new Date() } });
    throw e;
  }
  const done = await requests.findOneAndUpdate({ _id: id }, { $set: { productId: product._id, updatedAt: new Date() } }, { returnDocument: "after" });
  await audit({ storeId, actorId: reviewer._id, actorRole: reviewer.roles[0]!, action: "product.request.approve", entityType: "product_request", entityId: id, after: { productId: product._id, sku: product.sku, requestedBy: claimed.submittedByName } });
  return { request: done!, product };
}

export async function rejectProductRequest(id: string, reviewer: RequestActor, reason: string, storeId: string): Promise<ProductRequest> {
  if (!can(reviewer, "products.publish")) throw forbidden("Only a manager can reject products");
  if (reason.trim().length < 3) throw invalid("Tell the requester why");
  const requests = await col<ProductRequest>("productRequests");
  const now = new Date();
  const res = await requests.findOneAndUpdate(
    { _id: id, storeId, status: "pending" },
    { $set: { status: "rejected", reviewedBy: reviewer._id, reviewedByName: reviewer.name, reviewedAt: now, reviewNote: reason.slice(0, 300), updatedAt: now } },
    { returnDocument: "after" },
  );
  if (!res) throw conflict("already_reviewed", "This request was already reviewed.");
  await audit({ storeId, actorId: reviewer._id, actorRole: reviewer.roles[0]!, action: "product.request.reject", entityType: "product_request", entityId: id, after: { reason } });
  return res;
}

export async function listLeafCategories() {
  return (await leafCategories()).map((c) => ({ _id: c._id, name: c.name, slug: c.slug, path: c.path }));
}
