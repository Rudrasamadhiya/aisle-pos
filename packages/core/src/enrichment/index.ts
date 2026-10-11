/**
 * Product enrichment from a barcode
 * =================================
 *
 * When a stock clerk scans an unknown barcode at goods-inward, the system
 * fills in name, brand, pack size, image, ingredients and nutrition so nobody
 * has to type them.
 *
 * Source: **Open Food Facts** (openfoodfacts.org) — a free, keyless,
 * ODbL-licensed barcode database with strong Indian FMCG coverage (Amul,
 * Britannia, Parle, Haldiram's, Tata, ...) and per-100 g nutrition.
 *
 * Why an API rather than scraping retailer sites: scraping is brittle (any
 * markup change breaks it), usually violates the site's terms, and gets
 * IP-blocked under load. OFF publishes this data precisely so it can be
 * reused, and its licence permits it with attribution — which the shopper app
 * displays on every product that came from it.
 *
 * Every lookup is cached in `enrichment_cache` with a TTL index (see
 * `@aisle/db`), so re-scanning the same carton never hits the network twice,
 * and we stay a polite client of a volunteer-run service.
 */

import { fromRupees } from "../money/index";
import type { NutritionFacts, Product, UnitOfMeasure } from "../types/index";

export interface EnrichmentConfig {
  baseUrl: string;
  /** OFF asks every client to identify itself; anonymous traffic is throttled. */
  userAgent: string;
  timeoutMs?: number;
  retries?: number;
  fetchImpl?: typeof fetch;
}

/** Subset of the OFF v2 product object we actually consume. */
interface OffProduct {
  code?: string;
  product_name?: string;
  product_name_en?: string;
  product_name_in?: string;
  generic_name?: string;
  brands?: string;
  quantity?: string;
  product_quantity?: number | string;
  product_quantity_unit?: string;
  serving_size?: string;
  image_front_url?: string;
  image_url?: string;
  image_front_small_url?: string;
  ingredients_text?: string;
  ingredients_text_en?: string;
  allergens_tags?: string[];
  categories_tags?: string[];
  labels_tags?: string[];
  ingredients_analysis_tags?: string[];
  nutriscore_grade?: string;
  nova_group?: number;
  countries_tags?: string[];
  manufacturing_places?: string;
  nutriments?: Record<string, number | string | undefined>;
}

interface OffResponse {
  status: 0 | 1;
  status_verbose?: string;
  product?: OffProduct;
}

/** The normalised result handed to the catalogue importer. */
export interface EnrichedProduct {
  gtin: string;
  name: string;
  brandName?: string;
  description?: string;
  netQuantity?: number;
  netQuantityUnit?: UnitOfMeasure;
  unitOfMeasure: UnitOfMeasure;
  imageUrl?: string;
  imageThumbUrl?: string;
  ingredients?: string;
  allergens: string[];
  dietaryMark?: Product["dietaryMark"];
  nutrition: NutritionFacts | null;
  /** OFF category tags, used to suggest our own category. */
  sourceCategories: string[];
  /** A guessed GST slab from the category. Always reviewed by a human. */
  suggestedGstSlab?: Product["gstSlab"];
  countryOfOrigin?: string;
  /**
   * 0..1. How complete the record is. Low-confidence imports are flagged for
   * review instead of going straight onto the shelf with a wrong name.
   */
  confidence: number;
  /** Which of our fields this source populated, so manual edits are preserved. */
  fieldsFromSource: string[];
  attribution: { source: "Open Food Facts"; url: string; licence: "ODbL" };
}

export type EnrichmentResult =
  | { status: "found"; product: EnrichedProduct; raw: OffProduct }
  | { status: "not_found" }
  | { status: "error"; message: string; retryable: boolean };

const FIELDS = [
  "code",
  "product_name",
  "product_name_en",
  "product_name_in",
  "generic_name",
  "brands",
  "quantity",
  "product_quantity",
  "product_quantity_unit",
  "serving_size",
  "image_front_url",
  "image_url",
  "image_front_small_url",
  "ingredients_text",
  "ingredients_text_en",
  "allergens_tags",
  "categories_tags",
  "labels_tags",
  "ingredients_analysis_tags",
  "nutriscore_grade",
  "nova_group",
  "countries_tags",
  "manufacturing_places",
  "nutriments",
].join(",");

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Look up a barcode. Never throws: a dead network must degrade to "type it in
 * manually", not crash goods-inward.
 */
export async function lookupBarcode(gtin: string, config: EnrichmentConfig): Promise<EnrichmentResult> {
  const digits = gtin.replace(/\D/g, "");
  if (digits.length < 8) return { status: "not_found" };

  const fetchImpl = config.fetchImpl ?? fetch;
  const timeoutMs = config.timeoutMs ?? 6000;
  const retries = config.retries ?? 2;
  const url = `${config.baseUrl.replace(/\/$/, "")}/api/v2/product/${digits}.json?fields=${FIELDS}`;

  let lastError = "unknown error";

  for (let attempt = 0; attempt <= retries; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetchImpl(url, {
        headers: { "User-Agent": config.userAgent, Accept: "application/json" },
        signal: controller.signal,
      });

      if (res.status === 404) return { status: "not_found" };

      // 429 / 5xx are transient: back off and retry. 4xx otherwise is final.
      if (res.status === 429 || res.status >= 500) {
        lastError = `Open Food Facts returned HTTP ${res.status}`;
        if (attempt < retries) {
          // Exponential backoff with jitter, so a burst of scans does not
          // retry in lock-step and re-trigger the rate limit.
          await sleep(300 * 2 ** attempt + Math.floor(Math.random() * 200));
          continue;
        }
        return { status: "error", message: lastError, retryable: true };
      }

      if (!res.ok) {
        return { status: "error", message: `Open Food Facts returned HTTP ${res.status}`, retryable: false };
      }

      const body = (await res.json()) as OffResponse;
      if (body.status !== 1 || !body.product) return { status: "not_found" };

      const product = normaliseOffProduct(digits, body.product, config.baseUrl);
      if (!product) return { status: "not_found" };
      return { status: "found", product, raw: body.product };
    } catch (err) {
      const aborted = err instanceof Error && err.name === "AbortError";
      lastError = aborted ? `Timed out after ${timeoutMs} ms` : err instanceof Error ? err.message : String(err);
      if (attempt < retries) {
        await sleep(300 * 2 ** attempt);
        continue;
      }
    } finally {
      clearTimeout(timer);
    }
  }

  return { status: "error", message: lastError, retryable: true };
}

// ---------------------------------------------------------------------------
// Normalisation
// ---------------------------------------------------------------------------

function num(v: unknown): number | undefined {
  if (v === undefined || v === null || v === "") return undefined;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : undefined;
}

/** Round to sensible precision; OFF stores 0.30000000000000004-style noise. */
const r1 = (v: number | undefined) => (v === undefined ? undefined : Math.round(v * 10) / 10);

function cleanText(s: string | undefined): string | undefined {
  if (!s) return undefined;
  const t = s.replace(/\s+/g, " ").replace(/_/g, "").trim();
  return t.length > 0 ? t : undefined;
}

/** "en:milk" -> "Milk" */
function prettyTag(tag: string): string {
  const bare = tag.includes(":") ? tag.slice(tag.indexOf(":") + 1) : tag;
  return bare
    .split("-")
    .map((w) => (w ? w[0]!.toUpperCase() + w.slice(1) : w))
    .join(" ");
}

/**
 * Parse a quantity string like "500 ml", "1 L", "200g", "6 x 200 ml".
 * Multipacks multiply out, so "6 x 200 ml" is 1200 ml of product.
 */
export function parseQuantity(input: string | undefined): { value: number; unit: UnitOfMeasure } | null {
  if (!input) return null;
  const s = input.toLowerCase().replace(",", ".").trim();
  const multi = s.match(/^(\d+)\s*[x×*]\s*([\d.]+)\s*([a-z]+)/);
  const single = s.match(/([\d.]+)\s*([a-z]+)/);
  const m = multi ? { count: Number(multi[1]), value: Number(multi[2]), unit: multi[3]! } :
    single ? { count: 1, value: Number(single[1]), unit: single[2]! } : null;
  if (!m || !Number.isFinite(m.value) || m.value <= 0) return null;

  const total = m.count * m.value;
  switch (m.unit) {
    case "g":
    case "gm":
    case "gms":
    case "gr":
    case "grams":
      return { value: total, unit: "g" };
    case "kg":
    case "kgs":
      return { value: total, unit: "kg" };
    case "ml":
      return { value: total, unit: "ml" };
    case "l":
    case "lt":
    case "ltr":
    case "litre":
    case "liter":
      return { value: total, unit: "litre" };
    case "cl":
      return { value: total * 10, unit: "ml" };
    case "pcs":
    case "pc":
    case "pieces":
    case "n":
      return { value: total, unit: "piece" };
    default:
      return null;
  }
}

function extractNutrition(p: OffProduct): NutritionFacts | null {
  const n = p.nutriments ?? {};
  // OFF reports sodium in GRAMS per 100 g; Indian labels and our schema use mg.
  const sodiumG = num(n["sodium_100g"]);
  const saltG = num(n["salt_100g"]);
  // Salt is 2.5x sodium by mass; derive sodium when only salt is present.
  const sodiumMg = sodiumG !== undefined ? sodiumG * 1000 : saltG !== undefined ? (saltG / 2.5) * 1000 : undefined;

  let energyKcal = num(n["energy-kcal_100g"]);
  if (energyKcal === undefined) {
    const kj = num(n["energy-kj_100g"]) ?? num(n["energy_100g"]);
    // 1 kcal = 4.184 kJ
    if (kj !== undefined) energyKcal = kj / 4.184;
  }

  const facts: NutritionFacts = {
    servingSizeG: 100,
    energyKcal: energyKcal !== undefined ? Math.round(energyKcal) : undefined,
    proteinG: r1(num(n["proteins_100g"])),
    carbohydrateG: r1(num(n["carbohydrates_100g"])),
    ofWhichSugarsG: r1(num(n["sugars_100g"])),
    fatG: r1(num(n["fat_100g"])),
    ofWhichSaturatesG: r1(num(n["saturated-fat_100g"])),
    fibreG: r1(num(n["fiber_100g"])),
    sodiumMg: sodiumMg !== undefined ? Math.round(sodiumMg) : undefined,
    calciumMg: (() => {
      const g = num(n["calcium_100g"]);
      return g !== undefined ? Math.round(g * 1000) : undefined;
    })(),
    ironMg: (() => {
      const g = num(n["iron_100g"]);
      return g !== undefined ? r1(g * 1000) : undefined;
    })(),
  };

  const grade = p.nutriscore_grade?.toLowerCase();
  if (grade && ["a", "b", "c", "d", "e"].includes(grade)) {
    facts.nutriScore = grade as NutritionFacts["nutriScore"];
  }
  if (p.nova_group && [1, 2, 3, 4].includes(p.nova_group)) {
    facts.novaGroup = p.nova_group as NutritionFacts["novaGroup"];
  }

  // Strip undefined keys so the stored document stays clean.
  const cleaned = Object.fromEntries(Object.entries(facts).filter(([, v]) => v !== undefined)) as NutritionFacts;
  const meaningful = ["energyKcal", "proteinG", "carbohydrateG", "fatG"].some((k) => k in cleaned);
  return meaningful ? cleaned : null;
}

/**
 * Infer the Indian veg/non-veg mark. OFF's ingredient analysis is a heuristic,
 * so this only ever SUGGESTS — the green/brown dot on the pack is the legal
 * declaration and a human confirms it.
 */
function inferDietaryMark(p: OffProduct): Product["dietaryMark"] | undefined {
  const tags = [...(p.ingredients_analysis_tags ?? []), ...(p.labels_tags ?? [])];
  if (tags.includes("en:non-vegetarian") || tags.includes("en:contains-meat")) return "non_veg";
  if (tags.includes("en:vegan")) return "vegan";
  if (tags.includes("en:vegetarian") || tags.includes("en:green-dot")) return "veg";
  return undefined;
}

/**
 * Category -> GST slab heuristic for common Indian grocery lines. A starting
 * point that saves typing, never an authoritative classification: the HSN
 * code governs, and a person signs off on it.
 */
function suggestGstSlab(categories: string[]): Product["gstSlab"] | undefined {
  const has = (...needles: string[]) => categories.some((c) => needles.some((n) => c.includes(n)));
  if (has("fresh-milk", "milks", "curd", "fresh-vegetables", "fresh-fruits", "eggs", "flours", "rice")) return "GST_0";
  if (has("tea", "coffee", "spices", "sugar", "edible-oils", "paneer", "packaged-flour")) return "GST_5";
  if (has("butter", "cheese", "ghee", "dried-fruits", "nuts", "fruit-juices", "namkeen")) return "GST_12";
  if (has("biscuits", "chocolates", "breakfast-cereals", "pasta", "instant-noodles", "sauces", "jams", "ice-creams", "soaps", "shampoos", "toothpastes")) return "GST_18";
  if (has("carbonated-drinks", "sodas", "aerated")) return "GST_28";
  return undefined;
}

function normaliseOffProduct(gtin: string, p: OffProduct, baseUrl: string): EnrichedProduct | null {
  const name =
    cleanText(p.product_name_en) ??
    cleanText(p.product_name) ??
    cleanText(p.product_name_in) ??
    cleanText(p.generic_name);
  // Without a name the record is not usable for a shelf label or a receipt.
  if (!name) return null;

  const fields: string[] = ["name"];
  const brandName = cleanText(p.brands?.split(",")[0]);
  if (brandName) fields.push("brandName");

  const qty =
    parseQuantity(p.quantity) ??
    (num(p.product_quantity) !== undefined && p.product_quantity_unit
      ? parseQuantity(`${p.product_quantity} ${p.product_quantity_unit}`)
      : null);
  if (qty) fields.push("netQuantity");

  const imageUrl = p.image_front_url ?? p.image_url;
  if (imageUrl) fields.push("images");

  const ingredients = cleanText(p.ingredients_text_en) ?? cleanText(p.ingredients_text);
  if (ingredients) fields.push("ingredients");

  const allergens = (p.allergens_tags ?? []).map(prettyTag);
  if (allergens.length) fields.push("allergens");

  const nutrition = sanitiseNutrition(extractNutrition(p));
  if (nutrition) fields.push("nutrition");

  const dietaryMark = inferDietaryMark(p);
  if (dietaryMark) fields.push("dietaryMark");

  const categories = p.categories_tags ?? [];

  // Confidence: weighted completeness of the fields a shop actually relies on.
  const weights: Array<[boolean, number]> = [
    [true, 0.3], // name
    [Boolean(brandName), 0.15],
    [Boolean(qty), 0.15],
    [Boolean(imageUrl), 0.2],
    [Boolean(nutrition), 0.1],
    [Boolean(ingredients), 0.1],
  ];
  const confidence = Math.round(weights.reduce((s, [ok, w]) => s + (ok ? w : 0), 0) * 100) / 100;

  const discreteUnit: UnitOfMeasure = qty && (qty.unit === "piece") ? "piece" : "piece";
  const suggestedGstSlab = suggestGstSlab(categories);

  return {
    gtin,
    name: brandName && !name.toLowerCase().includes(brandName.toLowerCase()) ? `${brandName} ${name}` : name,
    ...(brandName ? { brandName } : {}),
    ...(cleanText(p.generic_name) ? { description: cleanText(p.generic_name)! } : {}),
    ...(qty ? { netQuantity: qty.value, netQuantityUnit: qty.unit } : {}),
    // Packaged goods sell by the piece even when the pack is measured in grams.
    unitOfMeasure: discreteUnit,
    ...(imageUrl ? { imageUrl } : {}),
    ...(p.image_front_small_url ? { imageThumbUrl: p.image_front_small_url } : {}),
    ...(ingredients ? { ingredients } : {}),
    allergens,
    ...(dietaryMark ? { dietaryMark } : {}),
    nutrition,
    sourceCategories: categories,
    ...(suggestedGstSlab ? { suggestedGstSlab } : {}),
    ...(p.countries_tags?.[0] ? { countryOfOrigin: prettyTag(p.countries_tags[0]) } : {}),
    confidence,
    fieldsFromSource: fields,
    attribution: {
      source: "Open Food Facts",
      url: `${baseUrl.replace(/\/$/, "")}/product/${gtin}`,
      licence: "ODbL",
    },
  };
}

/**
 * Drop physically impossible nutrient values from crowd-sourced data.
 *
 * Per 100 g, no macronutrient can exceed 100 g; energy cannot exceed ~900 kcal
 * (pure fat); sodium cannot exceed ~39,300 mg (pure salt is 39.3% sodium).
 * A value outside those bounds is a data-entry error (usually a unit slip,
 * mg typed as g), so it is removed rather than shown to a shopper.
 */
export function sanitiseNutrition(n: NutritionFacts | null | undefined): NutritionFacts | null {
  if (!n) return null;
  const out: NutritionFacts = { ...n };
  const grams: Array<keyof NutritionFacts> = ["proteinG", "carbohydrateG", "ofWhichSugarsG", "fatG", "ofWhichSaturatesG", "fibreG"];
  for (const k of grams) {
    const v = out[k];
    if (typeof v === "number" && (v < 0 || v > 100)) delete out[k];
  }
  if (typeof out.energyKcal === "number" && (out.energyKcal < 0 || out.energyKcal > 900)) delete out.energyKcal;
  if (typeof out.sodiumMg === "number" && (out.sodiumMg < 0 || out.sodiumMg > 40_000)) delete out.sodiumMg;
  if (typeof out.calciumMg === "number" && (out.calciumMg < 0 || out.calciumMg > 40_000)) delete out.calciumMg;
  if (typeof out.ironMg === "number" && (out.ironMg < 0 || out.ironMg > 1_000)) delete out.ironMg;
  // Sub-components cannot exceed their parent.
  if (out.ofWhichSugarsG !== undefined && out.carbohydrateG !== undefined && out.ofWhichSugarsG > out.carbohydrateG) delete out.ofWhichSugarsG;
  if (out.ofWhichSaturatesG !== undefined && out.fatG !== undefined && out.ofWhichSaturatesG > out.fatG) delete out.ofWhichSaturatesG;
  const meaningful = ["energyKcal", "proteinG", "carbohydrateG", "fatG"].some((k) => k in out);
  return meaningful ? out : null;
}

/** Below this, an import is queued for human review rather than auto-listed. */
export const ENRICHMENT_REVIEW_THRESHOLD = 0.6;

// Re-exported for the importer's MRP prompt.
export { fromRupees };
