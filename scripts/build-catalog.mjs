#!/usr/bin/env node
/**
 * Build the seed catalogue from Open Food Facts / Open Beauty Facts.
 *
 *   node scripts/build-catalog.mjs            # ~24 products per category
 *   node scripts/build-catalog.mjs --per 40
 *
 * Output: packages/db/src/seed/catalog.json — committed, so `npm run db:seed`
 * is offline and deterministic. Re-run this only to refresh the range.
 *
 * What is real:  barcodes, product names, brands, pack sizes, pack photos,
 *                ingredients, allergens and nutrition — all from OFF/OBF.
 * What is NOT:   prices. OFF does not carry prices, so MRP is generated from
 *                category and pack size with a deterministic hash. Shown as a
 *                plausible shelf price, never claimed to be the real MRP.
 *
 * Data licence: ODbL. The shopper app shows attribution on enriched products.
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUT = resolve(__dirname, "../packages/db/src/seed/catalog.json");
const UA = "AislePOS/1.0 (college DBMS project)";
const PER = Number(process.argv[process.argv.indexOf("--per") + 1]) || 24;

/**
 * Our category tree, each leaf mapped to the OFF/OBF category tag it pulls
 * from, its GST slab, a plausible price band per 100 g/ml (paise), and its
 * aisle in the seeded store.
 */
const CATEGORIES = [
  // path, name, sourceTag, db, gst, perUnitPaise range [min,max] per 100g/ml, fallback pack price range, aisle
  ["dairy/milk", "Milk", "milks", "off", "GST_0", [500, 900], [2800, 7000], "A1"],
  ["dairy/butter-ghee", "Butter & Ghee", "butters|ghee|dairy-spreads", "off", "GST_12", [4800, 6500], [5500, 29000], "A1"],
  ["dairy/cheese-paneer", "Cheese & Paneer", "cheeses", "off", "GST_12", [6000, 11000], [9000, 45000], "A1"],
  ["dairy/curd-yogurt", "Curd & Yogurt", "yogurts", "off", "GST_0", [700, 1800], [2500, 9000], "A1"],
  ["snacks/biscuits", "Biscuits & Cookies", "biscuits", "off", "GST_18", [900, 2600], [1000, 6000], "B2"],
  ["snacks/chips", "Chips & Crisps", "crisps|chips|potato-crisps", "off", "GST_12", [2400, 4500], [1000, 5000], "B2"],
  ["snacks/namkeen", "Namkeen", "salty-snacks", "off", "GST_12", [1600, 3200], [1000, 22000], "B2"],
  ["snacks/chocolates", "Chocolates", "chocolates", "off", "GST_18", [4500, 12000], [1000, 40000], "B3"],
  ["breakfast/cereals", "Breakfast Cereals", "breakfast-cereals", "off", "GST_18", [3500, 7000], [9000, 45000], "C1"],
  ["breakfast/spreads", "Jams, Honey & Spreads", "spreads|jams|honeys", "off", "GST_12", [2500, 7000], [9000, 45000], "C1"],
  ["beverages/tea", "Tea", "teas", "off", "GST_5", [3000, 9000], [4000, 60000], "C2"],
  ["beverages/coffee", "Coffee", "coffees", "off", "GST_18", [8000, 25000], [5000, 90000], "C2"],
  ["beverages/juices", "Juices", "fruit-juices", "off", "GST_12", [900, 1800], [2000, 13000], "D1"],
  ["beverages/soft-drinks", "Soft Drinks", "sodas", "off", "GST_28", [500, 1100], [2000, 10000], "D1"],
  ["staples/instant-food", "Noodles & Instant Food", "instant-noodles", "off", "GST_18", [1500, 3500], [1400, 20000], "E1"],
  ["staples/atta-flours", "Atta & Flours", "flours|wheat-flours|cereal-flours", "off", "GST_5", [400, 1200], [5000, 50000], "E2"],
  ["staples/rice", "Rice", "rices", "off", "GST_5", [600, 2500], [9000, 120000], "E2"],
  ["staples/oils", "Edible Oils", "vegetable-oils", "off", "GST_5", [1500, 3500], [15000, 120000], "E3"],
  ["staples/masala", "Masala & Spices", "spices", "off", "GST_5", [3000, 12000], [2000, 25000], "E3"],
  ["pantry/sauces", "Sauces & Ketchup", "sauces", "off", "GST_12", [1500, 4000], [5000, 25000], "F1"],
  ["pantry/pasta", "Pasta", "pastas", "off", "GST_18", [1800, 4000], [5000, 25000], "F1"],
  ["frozen/ice-cream", "Ice Cream", "ice-creams", "off", "GST_18", [2500, 6000], [2000, 45000], "G1"],
  ["personal-care/oral-care", "Oral Care", "toothpastes", "obf", "GST_18", [4000, 12000], [3000, 25000], "H1"],
  ["personal-care/bath", "Soaps & Body Wash", "soaps", "obf", "GST_18", [3000, 9000], [2500, 30000], "H1"],
  ["personal-care/hair", "Hair Care", "shampoos", "obf", "GST_18", [3500, 10000], [2000, 60000], "H2"],
];

const FIELDS = [
  "code", "product_name", "product_name_en", "generic_name", "brands", "quantity",
  "product_quantity", "product_quantity_unit", "image_front_url", "image_front_small_url",
  "ingredients_text", "ingredients_text_en", "allergens_tags", "ingredients_analysis_tags",
  "labels_tags", "nutriscore_grade", "nova_group", "nutriments", "categories_tags",
].join(",");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function gtinValid(code) {
  if (!/^\d{8}$|^\d{12,14}$/.test(code)) return false;
  const d = code.split("").map(Number);
  const check = d.pop();
  let sum = 0;
  for (let i = 0; i < d.length; i += 1) sum += d[d.length - 1 - i] * (i % 2 === 0 ? 3 : 1);
  return (10 - (sum % 10)) % 10 === check;
}

/** FNV-1a — a stable hash so prices do not change between runs. */
function hash(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0) / 0xffffffff;
}

function parseQty(q) {
  if (!q) return null;
  const s = String(q).toLowerCase().replace(",", ".");
  const multi = s.match(/(\d+)\s*[x×*]\s*([\d.]+)\s*(kg|g|gm|gms|ml|l|ltr|litre)\b/);
  const single = s.match(/([\d.]+)\s*(kg|g|gm|gms|grams|ml|l|ltr|litre|liter)\b/);
  const m = multi ? [Number(multi[1]) * Number(multi[2]), multi[3]] : single ? [Number(single[1]), single[2]] : null;
  if (!m || !Number.isFinite(m[0]) || m[0] <= 0) return null;
  const [v, u] = m;
  if (u === "kg") return { value: v * 1000, unit: "g", label: `${v} kg` };
  if (["g", "gm", "gms", "grams"].includes(u)) return { value: v, unit: "g", label: `${v} g` };
  if (u === "ml") return { value: v, unit: "ml", label: `${v} ml` };
  return { value: v * 1000, unit: "ml", label: `${v} L` };
}

/** Indian retail price points end in 0 or 5 (or .00) rupees. */
function toPricePoint(paise) {
  const rupees = paise / 100;
  if (rupees < 20) return Math.max(500, Math.round(rupees) * 100);
  if (rupees < 100) return Math.round(rupees / 5) * 500;
  return Math.round(rupees / 10) * 1000;
}

function priceFor(code, qty, perUnit, fallback) {
  const h = hash(code);
  if (qty && qty.value >= 5 && qty.value <= 5000) {
    const rate = perUnit[0] + h * (perUnit[1] - perUnit[0]);
    const raw = (qty.value / 100) * rate;
    return toPricePoint(Math.min(Math.max(raw, fallback[0]), fallback[1] * 2));
  }
  return toPricePoint(fallback[0] + h * (fallback[1] - fallback[0]));
}

function num(v) {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : undefined;
}

function nutrition(p) {
  const n = p.nutriments || {};
  const r1 = (v) => (v === undefined ? undefined : Math.round(v * 10) / 10);
  let kcal = num(n["energy-kcal_100g"]);
  if (kcal === undefined && num(n["energy_100g"]) !== undefined) kcal = num(n["energy_100g"]) / 4.184;
  const sodium = num(n["sodium_100g"]);
  const out = {
    servingSizeG: 100,
    energyKcal: kcal !== undefined ? Math.round(kcal) : undefined,
    proteinG: r1(num(n["proteins_100g"])),
    carbohydrateG: r1(num(n["carbohydrates_100g"])),
    ofWhichSugarsG: r1(num(n["sugars_100g"])),
    fatG: r1(num(n["fat_100g"])),
    ofWhichSaturatesG: r1(num(n["saturated-fat_100g"])),
    fibreG: r1(num(n["fiber_100g"])),
    sodiumMg: sodium !== undefined ? Math.round(sodium * 1000) : undefined,
    nutriScore: ["a", "b", "c", "d", "e"].includes(p.nutriscore_grade) ? p.nutriscore_grade : undefined,
    novaGroup: [1, 2, 3, 4].includes(p.nova_group) ? p.nova_group : undefined,
  };
  // Community data has typos (Parle-G at 3 kcal). Cross-check energy against
  // the Atwater estimate 4P + 4C + 9F; if they disagree badly, trust macros.
  if (out.proteinG !== undefined && out.carbohydrateG !== undefined && out.fatG !== undefined) {
    const atwater = 4 * out.proteinG + 4 * out.carbohydrateG + 9 * out.fatG;
    if (atwater > 20 && (out.energyKcal === undefined || Math.abs(out.energyKcal - atwater) / atwater > 0.35)) {
      out.energyKcal = Math.round(atwater);
    }
  }
  const clean = Object.fromEntries(Object.entries(out).filter(([, v]) => v !== undefined));
  return clean.energyKcal !== undefined || clean.proteinG !== undefined ? clean : null;
}

function dietary(p, db) {
  if (db === "obf") return undefined;
  const t = [...(p.ingredients_analysis_tags || []), ...(p.labels_tags || [])];
  if (t.includes("en:non-vegetarian")) return "non_veg";
  if (t.includes("en:vegan")) return "vegan";
  if (t.includes("en:vegetarian") || t.includes("en:green-dot")) return "veg";
  return undefined;
}

const titleCase = (s) =>
  // Capitalise after start, space or punctuation — but NOT after an
  // apostrophe, so "haldiram's" becomes "Haldiram's", not "Haldiram'S".
  s.replace(/\s+/g, " ").trim().toLowerCase().replace(/(^|[\s(\-/&.])([a-z])/g, (_m, p, c) => p + c.toUpperCase());

async function fetchCategory(tag, db, pageSize) {
  const host = db === "obf" ? "https://world.openbeautyfacts.org" : "https://world.openfoodfacts.org";
  const url = `${host}/api/v2/search?countries_tags_en=india&categories_tags_en=${tag}&fields=${FIELDS}&page_size=${pageSize}&sort_by=unique_scans_n`;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const res = await fetch(url, { headers: { "User-Agent": UA } });
      if (res.ok) return (await res.json()).products || [];
      process.stderr.write(`  HTTP ${res.status} for ${tag}, retrying\n`);
    } catch (e) {
      process.stderr.write(`  ${e.message} for ${tag}, retrying\n`);
    }
    await sleep(1500 * (attempt + 1));
  }
  return [];
}

const seen = new Set();
const seenNames = new Set();
const products = [];

const CORPORATE = /\b(limited|ltd|pvt|private|company|corporation|services|inc|llp|sa\/nv|agri|industries|foods? products)\b/i;
const CORPORATE_PREFIX = /^(the\s+)?[\w&.\s-]*?\b(limited|ltd|pvt\.? ltd|company|services sa\/nv|agri business limited)\b\s*/i;
const SIZE_IN_NAME = /\d+(\.\d+)?\s*(kg|g|gm|gms|ml|l|ltr|litre)\b/i;

/**
 * Category guards. OFF's category tags are crowd-sourced, so a "flours"
 * search also returns soya chunks and namkeen. Each risky category must match
 * one of these words or the record is skipped.
 */
const CATEGORY_RULES = {
  "staples/atta-flours": /\b(atta|ata|flour|maida|besan|suji|sooji|rava|ragi|corn ?starch|corn ?flour)\b/i,
  "staples/masala": /\b(masala|salt|powder|hing|haldi|turmeric|chilli|chili|jeera|cumin|spice|pepper|magic|coriander|garam)\b/i,
  "breakfast/spreads": /\b(jam|honey|spread|peanut|nutella|marmalade|chocolate|hazelnut)\b/i,
  "pantry/sauces": /\b(ketchup|sauce|mayo|mayonnaise|chutney|schezwan|soy|vinegar|dip|tomato)\b/i,
  "staples/rice": /\b(rice|basmati|poha|murmura|kurmura|sona|masoori)\b/i,
  "staples/oils": /\b(oil|ghee)\b/i,
  "dairy/butter-ghee": /\b(butter|ghee)\b/i,
  "snacks/chips": /\b(chips|crisps|wafers?|nachos|lays|kurkure|pringles)\b/i,
};

for (const [path, name, tag, db, gst, perUnit, fallback, aisle] of CATEGORIES) {
  const rule = CATEGORY_RULES[path];
  process.stdout.write(`${path.padEnd(28)} `);
  // Over-fetch: many records lack a photo or a usable name.
  let raw = [];
  for (const t of tag.split("|")) {
    if (raw.length >= PER * 3) break;
    raw = raw.concat(await fetchCategory(t, db, PER * 3));
    await sleep(800);
  }
  let kept = 0;
  for (const p of raw) {
    if (kept >= PER) break;
    const code = String(p.code || "").replace(/\D/g, "");
    if (!gtinValid(code) || seen.has(code)) continue;
    const pname = (p.product_name_en || p.product_name || "").trim();
    if (!pname || pname.length < 3 || !p.image_front_url) continue;
    // OFF's "brands" field often holds the manufacturer's legal name
    // ("Krbl Limited", "Coca-Cola Services SA/NV"). That belongs on an
    // invoice, not on a shelf label, so corporate-looking brands are dropped.
    const rawBrand = (p.brands || "").split(",")[0].trim();
    const brand = CORPORATE.test(rawBrand) || rawBrand.split(/\s+/).length > 3 ? "" : rawBrand;
    const cleanName = pname.replace(CORPORATE_PREFIX, "").replace(/\bis sold by\b.*$/i, "").trim();
    if (!cleanName || (rule && !rule.test(cleanName))) continue; // wrong-category record
    const qty = parseQty(p.quantity) || parseQty(`${p.product_quantity || ""} ${p.product_quantity_unit || ""}`);
    const brandWord = brand.toLowerCase().split(/[\s-]+/)[0] || "";
    const displayName = titleCase(
      brand && !cleanName.toLowerCase().includes(brandWord) ? `${brand} ${cleanName}` : cleanName,
    );
    // A name that is only the brand ("Colgate", "Maggi") is useless on a shelf label.
    if (displayName.split(" ").length < 2 || (brand && displayName.toLowerCase() === brand.toLowerCase())) continue;
    // Many OFF names already embed the pack size; do not print it twice.
    const nameHasSize = SIZE_IN_NAME.test(displayName);
    // Drop exact duplicates (same name and size listed under two barcodes).
    const nameKey = `${displayName.toLowerCase().replace(/[^a-z0-9]/g, "")}|${nameHasSize || !qty ? "" : qty.label}`;
    if (seenNames.has(nameKey)) continue;
    seenNames.add(nameKey);
    const mrp = priceFor(code, qty, perUnit, fallback);
    seen.add(code);
    kept += 1;
    products.push({
      gtin: code.length === 12 ? `0${code}` : code,
      name: qty && !nameHasSize ? `${displayName} ${qty.label}` : displayName,
      shortName: displayName.slice(0, 28),
      brand: brand ? titleCase(brand) : null,
      categoryPath: path,
      gstSlab: gst,
      mrpPaise: mrp,
      netQuantity: qty ? qty.value : null,
      netQuantityUnit: qty ? qty.unit : null,
      imageUrl: p.image_front_url,
      imageThumbUrl: p.image_front_small_url || p.image_front_url,
      ingredients: (p.ingredients_text_en || p.ingredients_text || "").trim() || null,
      allergens: (p.allergens_tags || []).map((t) => titleCase(t.replace(/^\w+:/, "").replace(/-/g, " "))),
      dietaryMark: dietary(p, db),
      nutrition: db === "off" ? nutrition(p) : null,
      isPerishable: path.startsWith("dairy/") || path.startsWith("frozen/") || path === "bakery/bread",
      aisle,
      source: db === "obf" ? "open_beauty_facts" : "open_food_facts",
    });
  }
  process.stdout.write(`${kept} kept of ${raw.length}\n`);
  await sleep(1200); // be a polite client of a volunteer-run service
}

const categories = CATEGORIES.map(([path, name, , , gst, , , aisle]) => ({ path, name, gstSlab: gst, aisle }));
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(
  OUT,
  JSON.stringify(
    {
      generatedAt: new Date().toISOString(),
      source: "Open Food Facts / Open Beauty Facts (ODbL). Prices are synthetic.",
      categories,
      products,
    },
    null,
    1,
  ),
);
console.log(`\nWrote ${products.length} products across ${categories.length} categories -> ${OUT}`);
