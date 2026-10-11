/**
 * Seed data
 * =========
 *
 *   npm run db:seed        (run `npm run db:migrate` first, or `npm run db:reset`)
 *
 * Builds a believable store with 90 days of trading history:
 *
 *  - 400 real products from Open Food Facts / Open Beauty Facts (catalog.json):
 *    real barcodes, names, pack photos, nutrition. Prices are synthetic.
 *  - A 13-aisle floor plan with ~500 addressable shelf positions.
 *  - Staff, tills, suppliers, customers, promotions.
 *  - ~6,000 historical bills, every one produced by the REAL `computeBill()`
 *    engine, so each balances to the paisa and the GST summary reconciles.
 *  - A stock ledger whose deltas sum exactly to `inventory.onHand` for every
 *    product — `reconcileStock()` returns an empty list on seeded data.
 *
 * Deterministic: a seeded PRNG means every run produces the same store, so
 * screenshots, tests and a viva demo are reproducible.
 *
 * Bulk-loaded with insertMany rather than transactions: this is a one-off
 * load into an empty database, which is exactly the case transactions are
 * not needed for.
 */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  computeBill,
  formatBillNumber,
  formatSku,
  gstinCheckChar,
  pointsEarned,
  sanitiseNutrition,
  tierForLifetimeSpend,
  paise,
  ulid,
  type Aisle,
  type Batch,
  type BillLineInput,
  type Brand,
  type Category,
  type Customer,
  type GstSlab,
  type Inventory,
  type LoyaltyLedgerEntry,
  type Paise,
  type PaymentTender,
  type Planogram,
  type Product,
  type ProductPrice,
  type Promotion,
  type Register,
  type Sale,
  type SaleItem,
  type Shelf,
  type Shift,
  type StaffUser,
  type StockLedgerEntry,
  type Store,
  type Supplier,
  type UnitOfMeasure,
} from "@aisle/core";
import { closeClient, getDb } from "../client";
import { hashSecret } from "../services/auth";
import { refreshDailyRollup } from "../services/analytics";
import { BAG } from "../services/checkout";

const __dirname = dirname(fileURLToPath(import.meta.url));
const HISTORY_DAYS = 90;
const DAY = 86_400_000;

// ---------------------------------------------------------------------------
// Demo credentials — also documented in README.md. Development data only.
// ---------------------------------------------------------------------------
export { DEMO_STAFF } from "./demo-accounts";
import { DEMO_STAFF } from "./demo-accounts";

// ---------------------------------------------------------------------------
// Deterministic randomness
// ---------------------------------------------------------------------------
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(20261010);
const between = (min: number, max: number) => min + rand() * (max - min);
const int = (min: number, max: number) => Math.floor(between(min, max + 1));
const pick = <T>(arr: readonly T[]): T => arr[Math.floor(rand() * arr.length)]!;
const chance = (p: number) => rand() < p;

/** Gaussian-ish via sum of uniforms, for natural-looking noise. */
const noise = (sd: number) => ((rand() + rand() + rand() + rand() - 2) / 0.577) * sd;

// ---------------------------------------------------------------------------
// Static reference data
// ---------------------------------------------------------------------------
interface CatalogFile {
  categories: Array<{ path: string; name: string; gstSlab: GstSlab; aisle: string }>;
  products: Array<{
    gtin: string;
    name: string;
    shortName: string;
    brand: string | null;
    categoryPath: string;
    gstSlab: GstSlab;
    mrpPaise: number;
    netQuantity: number | null;
    netQuantityUnit: "g" | "ml" | null;
    imageUrl: string;
    imageThumbUrl: string;
    ingredients: string | null;
    allergens: string[];
    dietaryMark?: Product["dietaryMark"];
    nutrition: Product["nutrition"];
    isPerishable: boolean;
    aisle: string;
    source: "open_food_facts" | "open_beauty_facts";
  }>;
}

const DEPARTMENTS: Record<string, { name: string; icon: string; color: string }> = {
  dairy: { name: "Dairy & Eggs", icon: "milk", color: "sky" },
  snacks: { name: "Snacks & Sweets", icon: "cookie", color: "amber" },
  breakfast: { name: "Breakfast", icon: "sunrise", color: "orange" },
  beverages: { name: "Beverages", icon: "cup-soda", color: "rose" },
  staples: { name: "Staples", icon: "wheat", color: "yellow" },
  pantry: { name: "Pantry", icon: "soup", color: "red" },
  frozen: { name: "Frozen", icon: "snowflake", color: "cyan" },
  "personal-care": { name: "Personal Care", icon: "sparkles", color: "violet" },
};

const AISLES: Array<{ code: string; name: string }> = [
  { code: "A1", name: "Dairy & Chilled" },
  { code: "B2", name: "Biscuits, Chips & Namkeen" },
  { code: "B3", name: "Chocolates & Confectionery" },
  { code: "C1", name: "Breakfast & Spreads" },
  { code: "C2", name: "Tea & Coffee" },
  { code: "D1", name: "Juices & Soft Drinks" },
  { code: "E1", name: "Noodles & Ready to Cook" },
  { code: "E2", name: "Atta, Rice & Flours" },
  { code: "E3", name: "Oils, Masala & Salt" },
  { code: "F1", name: "Sauces & Pasta" },
  { code: "G1", name: "Frozen & Ice Cream" },
  { code: "H1", name: "Oral Care & Bath" },
  { code: "H2", name: "Hair Care" },
];

/** Leaf-category extras: HSN, shelf life, popularity weight, Hindi/Hinglish synonyms. */
const LEAF: Record<string, { hsn: string; shelfLife: number; weight: number; keywords: string[] }> = {
  "dairy/milk": { hsn: "0401", shelfLife: 5, weight: 9, keywords: ["doodh", "dudh", "milk"] },
  "dairy/butter-ghee": { hsn: "0405", shelfLife: 120, weight: 4, keywords: ["makhan", "ghee", "desi ghee"] },
  "dairy/cheese-paneer": { hsn: "0406", shelfLife: 45, weight: 3, keywords: ["paneer", "cheese slice"] },
  "dairy/curd-yogurt": { hsn: "0403", shelfLife: 12, weight: 6, keywords: ["dahi", "curd", "yoghurt", "lassi"] },
  "snacks/biscuits": { hsn: "1905", shelfLife: 180, weight: 8, keywords: ["cookies", "biskut"] },
  "snacks/chips": { hsn: "2005", shelfLife: 120, weight: 7, keywords: ["wafers", "crisps", "chips"] },
  "snacks/namkeen": { hsn: "2106", shelfLife: 150, weight: 5, keywords: ["bhujia", "mixture", "farsan"] },
  "snacks/chocolates": { hsn: "1806", shelfLife: 270, weight: 5, keywords: ["chocolate", "choco"] },
  "breakfast/cereals": { hsn: "1904", shelfLife: 270, weight: 2, keywords: ["cornflakes", "muesli", "oats"] },
  "breakfast/spreads": { hsn: "2007", shelfLife: 365, weight: 2, keywords: ["jam", "honey", "shahad"] },
  "beverages/tea": { hsn: "0902", shelfLife: 540, weight: 4, keywords: ["chai", "chai patti"] },
  "beverages/coffee": { hsn: "2101", shelfLife: 540, weight: 2, keywords: ["kaafi", "instant coffee"] },
  "beverages/juices": { hsn: "2009", shelfLife: 240, weight: 3, keywords: ["ras", "fruit juice"] },
  "beverages/soft-drinks": { hsn: "2202", shelfLife: 180, weight: 6, keywords: ["cold drink", "soda", "thanda"] },
  "staples/instant-food": { hsn: "1902", shelfLife: 270, weight: 7, keywords: ["noodles", "maggi", "instant"] },
  "staples/atta-flours": { hsn: "1101", shelfLife: 120, weight: 5, keywords: ["gehu", "wheat flour", "aata"] },
  "staples/rice": { hsn: "1006", shelfLife: 540, weight: 4, keywords: ["chawal", "basmati"] },
  "staples/oils": { hsn: "1512", shelfLife: 365, weight: 4, keywords: ["tel", "cooking oil", "refined"] },
  "staples/masala": { hsn: "0910", shelfLife: 365, weight: 4, keywords: ["masala", "spices", "namak"] },
  "pantry/sauces": { hsn: "2103", shelfLife: 365, weight: 3, keywords: ["ketchup", "chutney"] },
  "pantry/pasta": { hsn: "1902", shelfLife: 365, weight: 2, keywords: ["macaroni", "spaghetti"] },
  "frozen/ice-cream": { hsn: "2105", shelfLife: 180, weight: 3, keywords: ["icecream", "kulfi"] },
  "personal-care/oral-care": { hsn: "3306", shelfLife: 730, weight: 3, keywords: ["toothpaste", "manjan", "dant"] },
  "personal-care/bath": { hsn: "3401", shelfLife: 730, weight: 3, keywords: ["sabun", "soap", "body wash"] },
  "personal-care/hair": { hsn: "3305", shelfLife: 730, weight: 2, keywords: ["shampoo", "baal", "hair oil"] },
};

const FIRST = ["Aarav", "Vivaan", "Aditya", "Ananya", "Diya", "Ishaan", "Saanvi", "Kabir", "Myra", "Reyansh", "Aadhya", "Arnav", "Kiara", "Vihaan", "Anika", "Rohan", "Sneha", "Neha", "Rahul", "Pooja", "Siddharth", "Tanvi", "Karthik", "Lakshmi", "Farhan", "Zoya", "Harpreet", "Gurleen", "Nikhil", "Riya"];
const LAST = ["Sharma", "Iyer", "Patel", "Reddy", "Nair", "Gupta", "Menon", "Rao", "Shetty", "Kulkarni", "Bose", "Das", "Singh", "Khan", "Joshi", "Hegde", "Pillai", "Verma", "Chopra", "Banerjee"];

// ---------------------------------------------------------------------------

async function main() {
  const started = Date.now();
  const catalog = JSON.parse(readFileSync(resolve(__dirname, "catalog.json"), "utf8")) as CatalogFile;
  const db = await getDb();
  const now = new Date();
  const log = (msg: string) => console.log(`  \x1b[32m✓\x1b[0m ${msg}`);

  console.log(`\n\x1b[1mSeeding Aisle\x1b[0m \x1b[2m(${catalog.products.length} products, ${HISTORY_DAYS} days of history)\x1b[0m\n`);

  // Wipe data collections but keep validators/indexes from the migration.
  const existing = (await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name);
  for (const name of existing) {
    if (name.startsWith("v_") || name.startsWith("system.") || name === "_migrations") continue;
    await db.collection(name).deleteMany({});
  }
  if (!existing.includes("products")) {
    console.error("\x1b[31mCollections are missing. Run `npm run db:migrate` first.\x1b[0m");
    process.exit(1);
  }

  // -- Store ---------------------------------------------------------------
  const gstinBody = "29AAKCA4821M1Z";
  const store: Store = {
    _id: ulid(),
    code: "BLR-01",
    name: "Aisle Mart — Koramangala",
    address: { line1: "42, 80 Feet Road", line2: "4th Block, Koramangala", city: "Bengaluru", state: "Karnataka", stateCode: "29", pincode: "560034", country: "India" },
    gstin: gstinBody + gstinCheckChar(gstinBody),
    phone: "+918041234567",
    email: "koramangala@aisle.store",
    timezone: "Asia/Kolkata",
    location: { type: "Point", coordinates: [77.6245, 12.9352] },
    floorPlan: { widthM: 34, depthM: 22 },
    openingHours: [0, 1, 2, 3, 4, 5, 6].map((d) => ({ day: d as 0, open: "07:00", close: "23:00" })),
    isActive: true,
    createdAt: new Date(now.getTime() - 400 * DAY),
    updatedAt: now,
  };
  await db.collection<Store>("stores").insertOne(store);
  log(`Store ${store.code} · GSTIN ${store.gstin}`);

  // -- Staff ---------------------------------------------------------------
  const staff: StaffUser[] = [];
  for (const s of DEMO_STAFF) {
    staff.push({
      _id: ulid(),
      storeIds: [store._id],
      employeeCode: s.code,
      name: s.name,
      email: s.email,
      passwordHash: await hashSecret(s.password),
      tillPinHash: s.pin ? await hashSecret(s.pin) : null,
      roles: [...s.roles],
      permissions: [],
      lastLoginAt: null,
      failedLoginCount: 0,
      lockedUntil: null,
      isActive: true,
      archivedAt: null,
      createdAt: new Date(now.getTime() - 300 * DAY),
      updatedAt: now,
    });
  }
  await db.collection<StaffUser>("staff_users").insertMany(staff);
  const cashiers = staff.filter((s) => s.roles.includes("cashier"));
  const manager = staff.find((s) => s.roles.includes("manager"))!;
  const clerk = staff.find((s) => s.roles.includes("stock_clerk"))!;
  log(`${staff.length} staff (Argon2id-hashed passwords and PINs)`);

  // -- Registers -----------------------------------------------------------
  const registers: Register[] = [1, 2, 3].map((n) => ({
    _id: ulid(),
    storeId: store._id,
    code: `TILL-${n}`,
    name: n === 3 ? "Express (10 items or fewer)" : `Counter ${n}`,
    deviceFingerprint: null,
    printerName: null,
    isActive: true,
    currentShiftId: null,
    createdAt: store.createdAt,
    updatedAt: now,
  }));
  await db.collection<Register>("registers").insertMany(registers);

  // -- Suppliers -----------------------------------------------------------
  const supplierDefs = [
    ["SUP-001", "Gujarat Co-op Milk Marketing Federation (Amul)", "24AAAAG5588Q1Z"],
    ["SUP-002", "Hindustan Unilever Distribution", "27AAACH1004N1Z"],
    ["SUP-003", "ITC Limited — FMCG", "19AAACI5950L1Z"],
    ["SUP-004", "Nestlé India Distribution", "07AAACN0255D1Z"],
    ["SUP-005", "Sri Lakshmi Traders (Local Wholesale)", "29ABCPL1234K1Z"],
  ] as const;
  const suppliers: Supplier[] = supplierDefs.map(([code, name, g]) => ({
    _id: ulid(),
    code,
    name,
    gstin: g + gstinCheckChar(g),
    contactName: `${pick(FIRST)} ${pick(LAST)}`,
    phone: `+9198${String(int(10000000, 99999999))}`,
    leadTimeDays: int(1, 5),
    paymentTermsDays: pick([7, 15, 30]),
    isActive: true,
    archivedAt: null,
    createdAt: store.createdAt,
    updatedAt: now,
  }));
  await db.collection<Supplier>("suppliers").insertMany(suppliers);

  // -- Categories (materialised path) --------------------------------------
  const categories: Category[] = [];
  const catByPath = new Map<string, Category>();
  let order = 0;
  for (const [slug, dep] of Object.entries(DEPARTMENTS)) {
    const c: Category = {
      _id: ulid(), slug, name: dep.name, parentId: null, path: `/${slug}`, depth: 0, iconKey: dep.icon, colorToken: dep.color,
      displayOrder: order++, isActive: true, archivedAt: null, createdAt: store.createdAt, updatedAt: now,
    };
    categories.push(c);
    catByPath.set(slug, c);
  }
  for (const leaf of catalog.categories) {
    const [root, child] = leaf.path.split("/") as [string, string];
    const parent = catByPath.get(root)!;
    const c: Category = {
      _id: ulid(), slug: child, name: leaf.name, parentId: parent._id, path: `/${root}/${child}`, depth: 1,
      iconKey: parent.iconKey, colorToken: parent.colorToken, displayOrder: order++, isActive: true, archivedAt: null, createdAt: store.createdAt, updatedAt: now,
    };
    categories.push(c);
    catByPath.set(leaf.path, c);
  }
  await db.collection<Category>("categories").insertMany(categories);
  log(`${categories.length} categories (${Object.keys(DEPARTMENTS).length} departments)`);

  // -- Floor plan: aisles and shelves --------------------------------------
  const aisles: Aisle[] = AISLES.map((a, i) => ({
    _id: ulid(),
    storeId: store._id,
    code: a.code,
    name: a.name,
    // Aisles run front-to-back, 2.4 m apart, starting 3 m in from the left wall.
    position: { x: 3 + i * 2.35, y: 5, rotationDeg: 90 },
    lengthM: 12,
    sequence: i,
    createdAt: store.createdAt,
    updatedAt: now,
  }));
  await db.collection<Aisle>("aisles").insertMany(aisles);
  const aisleByCode = new Map(aisles.map((a) => [a.code, a]));

  const shelves: Shelf[] = [];
  const shelvesByAisle = new Map<string, Shelf[]>();
  const LEVEL_CODE = ["A", "B", "C", "D"];
  for (const a of aisles) {
    const list: Shelf[] = [];
    // Bays 1-5 on the left face, 6-10 on the right; levels A (floor) to D.
    for (let bay = 1; bay <= 10; bay += 1) {
      for (let level = 1; level <= 4; level += 1) {
        const s: Shelf = {
          _id: ulid(),
          storeId: store._id,
          aisleId: a._id,
          code: `${a.code}-${String(bay).padStart(2, "0")}-${LEVEL_CODE[level - 1]}`,
          bay,
          level,
          side: bay <= 5 ? "left" : "right",
          capacityUnits: 60,
          createdAt: store.createdAt,
          updatedAt: now,
        };
        list.push(s);
        shelves.push(s);
      }
    }
    // Eye level (B, C) first: that is where a merchandiser puts the sellers.
    shelvesByAisle.set(a._id, list.sort((x, y) => Math.abs(x.level - 2.5) - Math.abs(y.level - 2.5) || x.bay - y.bay));
  }
  await db.collection<Shelf>("shelves").insertMany(shelves);
  log(`${aisles.length} aisles, ${shelves.length} shelf positions`);

  // -- Brands --------------------------------------------------------------
  const brandBySlug = new Map<string, Brand>();
  for (const p of catalog.products) {
    if (!p.brand) continue;
    const slug = p.brand.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    if (!slug || brandBySlug.has(slug)) continue;
    brandBySlug.set(slug, { _id: ulid(), slug, name: p.brand, archivedAt: null, createdAt: store.createdAt, updatedAt: now });
  }
  await db.collection<Brand>("brands").insertMany([...brandBySlug.values()]);

  // -- Products, prices, planogram ------------------------------------------
  const products: Product[] = [];
  const prices: ProductPrice[] = [];
  const planograms: Planogram[] = [];
  const popularity = new Map<string, number>();
  const costOf = new Map<string, Paise>();
  const priceOf = new Map<string, Paise>();
  let skuSeq = 0;
  const shelfCursor = new Map<string, number>();

  for (const src of catalog.products) {
    const category = catByPath.get(src.categoryPath)!;
    const leaf = LEAF[src.categoryPath]!;
    const brand = src.brand ? brandBySlug.get(src.brand.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")) : undefined;
    const createdAt = new Date(now.getTime() - int(120, 360) * DAY);
    const uom: UnitOfMeasure = "piece";
    const p: Product = {
      _id: ulid(createdAt.getTime()),
      gtin: src.gtin,
      sku: formatSku(category.slug.replace(/-/g, "").slice(0, 4), ++skuSeq),
      name: src.name,
      shortName: src.shortName.slice(0, 40),
      brandId: brand?._id ?? null,
      categoryId: category._id,
      unitOfMeasure: uom,
      ...(src.netQuantity ? { netQuantity: src.netQuantity, netQuantityUnit: src.netQuantityUnit as UnitOfMeasure } : {}),
      gstSlab: src.gstSlab,
      hsnCode: leaf.hsn,
      mrp: paise(src.mrpPaise),
      images: [{ url: src.imageUrl, alt: src.name, isPrimary: true, source: "open_food_facts" }],
      nutrition: sanitiseNutrition(src.nutrition),
      ...(src.ingredients ? { ingredients: src.ingredients.slice(0, 2000) } : {}),
      ...(src.allergens.length ? { allergens: src.allergens.slice(0, 12) } : {}),
      ...(src.dietaryMark ? { dietaryMark: src.dietaryMark } : {}),
      isPerishable: src.isPerishable,
      shelfLifeDays: leaf.shelfLife,
      storageInstruction: src.categoryPath.startsWith("dairy/") ? "Keep refrigerated below 4°C" : src.categoryPath.startsWith("frozen/") ? "Store frozen at -18°C" : "Store in a cool, dry place",
      soldByWeight: false,
      searchKeywords: leaf.keywords,
      searchText: [src.name, src.brand, category.name, ...leaf.keywords].filter(Boolean).join(" "),
      enrichment: { source: "open_food_facts", fetchedAt: createdAt, confidence: src.nutrition ? 0.9 : 0.7, fieldsFromSource: ["name", "images", ...(src.nutrition ? ["nutrition"] : [])] },
      isActive: true,
      archivedAt: null,
      createdAt,
      updatedAt: now,
    };
    products.push(p);

    // Popularity: category weight x a long-tail factor, so a few products
    // dominate the top-sellers chart the way they do in a real shop.
    popularity.set(p._id, leaf.weight * Math.pow(rand(), 2.2) * (src.mrpPaise < 5000 ? 1.6 : src.mrpPaise > 30000 ? 0.45 : 1));

    // Current price: most sell at MRP; about a quarter below it.
    const discounted = chance(0.27);
    const sell = discounted ? paise(Math.max(100, Math.round((src.mrpPaise * (1 - between(0.05, 0.18))) / 100) * 100)) : paise(src.mrpPaise);
    const cost = paise(Math.round(sell * between(0.72, 0.86)));
    costOf.set(p._id, cost);
    priceOf.set(p._id, sell);

    // A third of products get a price history, so the shopper app's price
    // sparkline and the admin's change feed have something to show.
    if (chance(0.33)) {
      const changedAt = new Date(now.getTime() - int(4, 55) * DAY - int(0, 12) * 3_600_000);
      const oldSell = paise(Math.min(src.mrpPaise, Math.round((sell * between(0.92, 1.12)) / 100) * 100));
      prices.push({
        _id: ulid(createdAt.getTime()), productId: p._id, storeId: null, sellingPrice: oldSell, costPrice: paise(Math.round(oldSell * 0.8)), mrp: p.mrp,
        effectiveFrom: createdAt, effectiveTo: changedAt, reason: "initial", changedBy: manager._id, createdAt, updatedAt: changedAt,
      });
      prices.push({
        _id: ulid(changedAt.getTime()), productId: p._id, storeId: null, sellingPrice: sell, costPrice: cost, mrp: p.mrp,
        effectiveFrom: changedAt, effectiveTo: null, reason: discounted ? "promotion" : "revision", changedBy: manager._id, createdAt: changedAt, updatedAt: changedAt,
      });
    } else {
      prices.push({
        _id: ulid(createdAt.getTime()), productId: p._id, storeId: null, sellingPrice: sell, costPrice: cost, mrp: p.mrp,
        effectiveFrom: createdAt, effectiveTo: null, reason: "initial", changedBy: manager._id, createdAt, updatedAt: createdAt,
      });
    }

    // Shelf placement within the category's aisle, eye-level first.
    const aisle = aisleByCode.get(src.aisle)!;
    const list = shelvesByAisle.get(aisle._id)!;
    const cursor = shelfCursor.get(aisle._id) ?? 0;
    const shelf = list[cursor % list.length]!;
    shelfCursor.set(aisle._id, cursor + 1);
    planograms.push({
      _id: ulid(), storeId: store._id, productId: p._id, shelfId: shelf._id, facings: int(2, 5), isPrimaryLocation: true,
      assignedAt: createdAt, assignedBy: manager._id, createdAt, updatedAt: now,
    });
  }
  await db.collection<Product>("products").insertMany(products);
  await db.collection<ProductPrice>("product_prices").insertMany(prices);
  await db.collection<Planogram>("planograms").insertMany(planograms);
  log(`${products.length} products, ${prices.length} price rows, ${planograms.length} shelf placements`);

  // -- Customers -----------------------------------------------------------
  const customers: Customer[] = [];
  const usedPhones = new Set<string>();
  for (let i = 0; i < 80; i += 1) {
    let phone = "";
    do phone = `+91${pick(["98", "97", "99", "88", "70", "81", "63"])}${String(int(10000000, 99999999))}`;
    while (usedPhones.has(phone));
    usedPhones.add(phone);
    const first = pick(FIRST);
    const created = new Date(now.getTime() - int(30, 380) * DAY);
    customers.push({
      _id: ulid(created.getTime()),
      phone,
      name: `${first} ${pick(LAST)}`,
      ...(chance(0.6) ? { email: `${first.toLowerCase()}.${i}@example.com` } : {}),
      otpHash: null,
      otpExpiresAt: null,
      otpAttempts: 0,
      loyaltyTier: "bronze",
      loyaltyPoints: 0,
      lifetimeSpend: paise(0),
      visitCount: 0,
      homeStoreId: store._id,
      preferences: chance(0.4) ? { dietaryMark: "veg" } : {},
      consent: { marketing: chance(0.35), personalisation: chance(0.8), updatedAt: created },
      archivedAt: null,
      lastSeenAt: null,
      createdAt: created,
      updatedAt: created,
    });
  }
  // A well-known demo shopper whose history fills the "past orders" screen.
  const demoPhone = "+919876543210";
  customers[0] = { ...customers[0]!, phone: demoPhone, name: "Ananya Rao", email: "ananya.rao@example.com", createdAt: new Date(now.getTime() - 200 * DAY) };
  // Loyal regulars get most of the attributed visits.
  const customerWeight = customers.map((_, i) => (i === 0 ? 14 : i < 15 ? 6 : i < 40 ? 2 : 0.6));
  const totalCustomerWeight = customerWeight.reduce((s, w) => s + w, 0);
  const pickCustomer = () => {
    let r = rand() * totalCustomerWeight;
    for (let i = 0; i < customers.length; i += 1) {
      r -= customerWeight[i]!;
      if (r <= 0) return customers[i]!;
    }
    return customers[0]!;
  };

  // -- Promotions ----------------------------------------------------------
  const cat = (p: string) => catByPath.get(p)!._id;
  const maggiIds = products.filter((p) => /maggi/i.test(p.name)).map((p) => p._id).slice(0, 6);
  const promo = (o: Partial<Promotion> & Pick<Promotion, "code" | "name" | "kind" | "scope" | "benefit">): Promotion => ({
    _id: ulid(), description: "", storeIds: null, stackable: false, priority: 10, validFrom: new Date(now.getTime() - 20 * DAY), validTo: new Date(now.getTime() + 25 * DAY),
    usageLimitTotal: null, usageLimitPerCustomer: null, usageCount: 0, requiresLoyaltyTier: null, isActive: true, archivedAt: null, createdAt: now, updatedAt: now, ...o,
  });
  const promotions: Promotion[] = [
    promo({ code: "BISCUIT-B2G1", name: "Buy 2 Get 1 on biscuits", kind: "buy_x_get_y", scope: { categoryIds: [cat("snacks/biscuits")] }, benefit: { buyQuantity: 2, getQuantity: 1 }, priority: 5 }),
    promo({ code: "CHOCO10", name: "10% off chocolates", kind: "percentage_off", scope: { categoryIds: [cat("snacks/chocolates")] }, benefit: { percentOff: 10, maxDiscount: paise(5000) }, priority: 8 }),
    promo({ code: "BIGBASKET100", name: "₹100 off on ₹1,500+", kind: "threshold_discount", scope: { minBillValue: paise(150000) }, benefit: { flatOff: paise(10000) }, priority: 50 }),
    promo({ code: "GOLD-DAIRY5", name: "Gold members: 5% off dairy", kind: "percentage_off", scope: { categoryIds: [catByPath.get("dairy")!._id] }, benefit: { percentOff: 5 }, stackable: true, priority: 20, requiresLoyaltyTier: "gold" }),
    ...(maggiIds.length >= 3 ? [promo({ code: "MAGGI3", name: "Any 3 Maggi for ₹150", kind: "bundle_price", scope: { productIds: maggiIds, minQuantity: 3 }, benefit: { bundlePrice: paise(15000) }, priority: 6 })] : []),
  ];
  await db.collection<Promotion>("promotions").insertMany(promotions);
  log(`${promotions.length} live promotions`);

  // -- Final stock levels --------------------------------------------------
  const finalOnHand = new Map<string, number>();
  for (const p of products) {
    const r = rand();
    // ~4% out of stock, ~10% running low — enough to make the stock radar real.
    finalOnHand.set(p._id, r < 0.04 ? 0 : r < 0.14 ? int(1, 6) : int(14, 90));
  }

  // -- 90 days of trading --------------------------------------------------
  const weighted = products.map((p) => ({ p, w: popularity.get(p._id)! }));
  const totalWeight = weighted.reduce((s, x) => s + x.w, 0);
  const pickProduct = () => {
    let r = rand() * totalWeight;
    for (const x of weighted) {
      r -= x.w;
      if (r <= 0) return x.p;
    }
    return weighted[0]!.p;
  };
  const brandName = new Map([...brandBySlug.values()].map((b) => [b._id, b.name]));
  const productById = new Map(products.map((p) => [p._id, p]));

  const sales: Sale[] = [];
  const shifts: Shift[] = [];
  const soldQty = new Map<string, Array<{ at: Date; qty: number; saleId: string; cashierId: string }>>();
  const loyaltyEntries: LoyaltyLedgerEntry[] = [];
  const custState = new Map(customers.map((c) => [c._id, { points: 0, spend: 0, visits: 0, last: null as Date | null }]));
  let billSeq = 0;

  const todayStartIST = (() => {
    const ist = new Date(now.getTime() + 5.5 * 3_600_000);
    ist.setUTCHours(0, 0, 0, 0);
    return new Date(ist.getTime() - 5.5 * 3_600_000);
  })();
  const nowHourIST = new Date(now.getTime() + 5.5 * 3_600_000).getUTCHours() + new Date(now.getTime() + 5.5 * 3_600_000).getUTCMinutes() / 60;

  // Hourly shape of a neighbourhood grocery: breakfast bump, lunch dip, big evening peak.
  const HOUR_WEIGHT: Record<number, number> = { 7: 2, 8: 4, 9: 5, 10: 6, 11: 6, 12: 5, 13: 4, 14: 3, 15: 3, 16: 4, 17: 6, 18: 9, 19: 10, 20: 9, 21: 6, 22: 3 };
  const hours = Object.entries(HOUR_WEIGHT).map(([h, w]) => ({ h: Number(h), w }));
  const hourTotal = hours.reduce((s, x) => s + x.w, 0);
  const pickHour = () => {
    let r = rand() * hourTotal;
    for (const x of hours) {
      r -= x.w;
      if (r <= 0) return x.h;
    }
    return 19;
  };

  for (let d = HISTORY_DAYS; d >= 0; d -= 1) {
    const dayStart = new Date(todayStartIST.getTime() - d * DAY);
    const dow = new Date(dayStart.getTime() + 5.5 * 3_600_000).getUTCDay();
    const weekend = dow === 0 || dow === 6;
    // Gentle growth trend plus a payday bump in the first days of the month.
    const dom = new Date(dayStart.getTime() + 5.5 * 3_600_000).getUTCDate();
    const growth = 1 + ((HISTORY_DAYS - d) / HISTORY_DAYS) * 0.28;
    const payday = dom <= 5 ? 1.18 : 1;
    let bills = Math.round((weekend ? 92 : 58) * growth * payday + noise(7));
    // QR adoption ramps from launch (~6%) to a mature ~45% over the period.
    const qrAdoption = 0.06 + (0.4 * (HISTORY_DAYS - d)) / HISTORY_DAYS;

    if (d === 0) bills = Math.round(bills * Math.max(0, Math.min(1, (nowHourIST - 7) / 16)));

    // Two shifts per till per day: 07:00-15:00 and 15:00-23:00.
    const dayShifts = new Map<string, Shift>();
    for (const reg of registers) {
      for (const [slot, open, close] of [["am", 7, 15], ["pm", 15, 23]] as const) {
        if (d === 0 && open > nowHourIST) continue;
        const cashier = cashiers[(registers.indexOf(reg) + (slot === "pm" ? 1 : 0) + d) % cashiers.length]!;
        const openedAt = new Date(dayStart.getTime() + open * 3_600_000 + int(0, 10) * 60_000);
        const isOpenNow = d === 0 && nowHourIST < close;
        const float = paise(200000);
        const s: Shift = {
          _id: ulid(openedAt.getTime()), storeId: store._id, registerId: reg._id, cashierId: cashier._id, openedAt,
          closedAt: isOpenNow ? null : new Date(dayStart.getTime() + close * 3_600_000 + int(0, 15) * 60_000),
          openingFloat: float, cashIn: paise(0), cashOut: paise(0), expectedCash: float, declaredCash: null, variance: null,
          salesCount: 0, salesTotal: paise(0), voidCount: 0, returnCount: 0, status: isOpenNow ? "open" : "closed",
          ...(isOpenNow ? {} : { closedBy: cashier._id }), createdAt: openedAt, updatedAt: openedAt,
        };
        // Today's still-open shifts are closed here; the demo opens fresh ones at the till.
        if (isOpenNow) {
          s.status = "closed";
          s.closedAt = new Date(Math.min(now.getTime() - 60_000, dayStart.getTime() + close * 3_600_000));
          s.closedBy = cashier._id;
        }
        dayShifts.set(`${reg._id}:${slot}`, s);
        shifts.push(s);
      }
    }
    if (dayShifts.size === 0) continue;

    for (let b = 0; b < bills; b += 1) {
      const hour = pickHour();
      if (d === 0 && hour + 1 > nowHourIST) continue;
      const at = new Date(dayStart.getTime() + hour * 3_600_000 + int(0, 59) * 60_000 + int(0, 59) * 1000);
      if (at > now) continue;

      // Basket: 1-22 lines, skewed small, with occasional big weekly shops.
      const lineCount = Math.max(1, Math.min(22, Math.round(Math.exp(between(0.3, weekend ? 2.6 : 2.3)))));
      const chosen = new Map<string, number>();
      for (let i = 0; i < lineCount; i += 1) {
        const p = pickProduct();
        chosen.set(p._id, (chosen.get(p._id) ?? 0) + (chance(0.82) ? 1 : int(2, 4)));
      }
      const express = lineCount <= 10 && chance(0.4);
      const regIndex = express ? 2 : int(0, 1);
      const reg = registers[regIndex]!;
      const shift = dayShifts.get(`${reg._id}:${hour < 15 ? "am" : "pm"}`) ?? [...dayShifts.values()][0]!;

      const usedQr = chance(qrAdoption);
      const customer = usedQr || chance(0.38) ? pickCustomer() : null;

      const lines: BillLineInput[] = [...chosen.entries()].map(([pid, qty]) => {
        const p = productById.get(pid)!;
        return {
          productId: p._id, gtin: p.gtin, sku: p.sku, name: p.name, categoryId: p.categoryId,
          ...(p.brandId && brandName.get(p.brandId) ? { brandName: brandName.get(p.brandId)! } : {}),
          hsnCode: p.hsnCode!, quantity: qty, unitOfMeasure: p.unitOfMeasure,
          unitPrice: priceOf.get(p._id)!, mrp: p.mrp, gstSlab: p.gstSlab,
          capturedVia: usedQr && chance(0.88) ? "qr_handoff" : "scan",
        };
      });
      const bags = chance(0.35) ? int(1, 2) : 0;
      const bill = computeBill({
        lines,
        isInterState: false,
        ...(bags ? { bags: { count: bags, ...BAG } } : {}),
        ...(bill_threshold(lines) ? { billDiscount: paise(10000) } : {}),
      });

      // Payment mix of an urban Indian grocery in 2026: UPI-first.
      const r = rand();
      const method: PaymentTender["method"] = r < 0.58 ? "upi" : r < 0.84 ? "cash" : "card";
      const tender: PaymentTender = { method, amount: bill.grandTotal, status: "captured", processedAt: at };
      if (method === "cash") {
        const notes = [10000, 20000, 50000, 200000];
        const handed = notes.find((n) => n >= bill.grandTotal) ?? Math.ceil(bill.grandTotal / 50000) * 50000;
        tender.tendered = paise(handed);
        tender.change = paise(handed - bill.grandTotal);
      } else {
        tender.reference = `${method.toUpperCase()}-${ulid(at.getTime()).slice(-10)}`;
        if (method === "card") {
          tender.cardLast4 = String(int(1000, 9999));
          tender.cardNetwork = pick(["VISA", "MASTERCARD", "RUPAY"]);
        } else tender.upiVpa = `${pick(FIRST).toLowerCase()}${int(1, 99)}@${pick(["okhdfcbank", "ybl", "paytm", "okaxis"])}`;
      }

      // Checkout duration: scanning costs ~4 s an item; the QR handoff ~1 s.
      const itemCount = bill.lines.length;
      const secs = Math.max(12, Math.round(usedQr ? 20 + itemCount * 1.3 + noise(5) : 28 + itemCount * 4.2 + noise(8)));

      const saleId = ulid(at.getTime());
      const billNumber = formatBillNumber(store.code, ++billSeq, at);
      const cs = customer ? custState.get(customer._id)! : null;
      const tier = cs ? tierForLifetimeSpend(paise(cs.spend)) : "bronze";
      const earned = customer ? pointsEarned(bill.grandTotal, tier) : 0;
      if (customer && cs) {
        cs.points += earned;
        cs.spend += bill.grandTotal;
        cs.visits += 1;
        cs.last = at;
        if (earned > 0) loyaltyEntries.push({ _id: ulid(at.getTime()), customerId: customer._id, storeId: store._id, type: "earn", points: earned, balanceAfter: cs.points, saleId, expiresAt: new Date(at.getTime() + 365 * DAY), occurredAt: at });
      }

      const allLines = bill.bagLine ? [...bill.lines, bill.bagLine] : bill.lines;
      const items: SaleItem[] = allLines.map((l) => ({
        lineNo: l.lineNo, productId: l.productId, gtin: l.gtin, sku: l.sku, name: l.name, categoryId: l.categoryId,
        ...(l.brandName ? { brandName: l.brandName } : {}), ...(l.hsnCode ? { hsnCode: l.hsnCode } : {}),
        quantity: l.quantity, unitOfMeasure: l.unitOfMeasure, unitPrice: l.unitPrice, mrp: l.mrp, discount: l.discount,
        taxableValue: l.taxableValue, gstSlab: l.gstSlab, gstRate: l.gstRate, cgst: l.cgst, sgst: l.sgst, igst: l.igst, lineTotal: l.lineTotal,
        batchId: null, expiryDate: null, capturedVia: l.capturedVia, voided: false,
      }));

      const voided = d > 0 && chance(0.006);
      sales.push({
        _id: saleId, billNumber, storeId: store._id, registerId: reg._id, shiftId: shift._id, cashierId: shift.cashierId,
        customerId: customer?._id ?? null, cartId: null, status: voided ? "voided" : "completed", items,
        grossSubtotal: bill.grossSubtotal, itemDiscountTotal: bill.itemDiscountTotal, billDiscountTotal: bill.billDiscountTotal,
        taxableTotal: bill.taxableTotal, cgstTotal: bill.cgstTotal, sgstTotal: bill.sgstTotal, igstTotal: bill.igstTotal, taxTotal: bill.taxTotal,
        roundOff: bill.roundOff, grandTotal: bill.grandTotal, payments: [tender], amountPaid: bill.grandTotal, amountDue: paise(0),
        ...(bill.bagLine ? { bagCount: bill.bagLine.quantity, bagCharge: bill.bagLine.lineTotal } : {}),
        loyalty: customer ? { pointsEarned: earned, pointsRedeemed: 0, redemptionValue: paise(0), tierAtSale: tier } : null,
        qrHandoff: usedQr ? { cartTokenId: ulid(at.getTime()), itemsFromCart: bill.lines.filter((l) => l.capturedVia === "qr_handoff").length, itemsAddedAtTill: bill.lines.filter((l) => l.capturedVia !== "qr_handoff").length, secondsSaved: bill.lines.filter((l) => l.capturedVia === "qr_handoff").length * 4 } : null,
        invoice: { gstin: store.gstin, placeOfSupply: "29-Karnataka", isInterState: false },
        completedAt: at, checkoutDurationSeconds: secs,
        ...(voided ? { voidedAt: new Date(at.getTime() + 120_000), voidedBy: manager._id, voidReason: "Customer changed mind" } : {}),
        createdAt: at, updatedAt: at,
      });

      if (!voided) {
        shift.salesCount += 1;
        shift.salesTotal = paise(shift.salesTotal + bill.grandTotal);
        if (method === "cash") shift.expectedCash = paise(shift.expectedCash + bill.grandTotal);
        for (const l of bill.lines) {
          const arr = soldQty.get(l.productId) ?? [];
          arr.push({ at, qty: l.quantity, saleId, cashierId: shift.cashierId });
          soldQty.set(l.productId, arr);
        }
      } else {
        shift.voidCount += 1;
      }
    }

    // Close the day's shifts with a realistic drawer count: mostly exact,
    // sometimes a few rupees out, rarely a real shortage.
    for (const s of dayShifts.values()) {
      const v = chance(0.7) ? 0 : chance(0.85) ? int(-5, 5) * 100 : int(-60, -20) * 100;
      s.declaredCash = paise(s.expectedCash + v);
      s.variance = paise(v);
      s.status = d > 3 ? "reconciled" : "closed";
    }
  }

  function bill_threshold(lines: BillLineInput[]) {
    const gross = lines.reduce((s, l) => s + l.unitPrice * l.quantity, 0);
    return gross >= 150000 && chance(0.9);
  }

  // Bulk insert in chunks to keep each batch well under the 48 MB message limit.
  for (let i = 0; i < sales.length; i += 1000) await db.collection<Sale>("sales").insertMany(sales.slice(i, i + 1000), { ordered: false });
  await db.collection<Shift>("shifts").insertMany(shifts);
  log(`${sales.length.toLocaleString("en-IN")} bills across ${shifts.length} shifts`);

  // -- Inventory, batches and a ledger that reconciles exactly ---------------
  // Each product gets: an "opening" lot received before the history window,
  // sized to cover everything later sold from it, plus 1-2 current lots that
  // make up today's stock. Sales consume the opening lot. Therefore:
  //   sum(ledger) = opening + current - sold = current = onHand.
  const inventory: Inventory[] = [];
  const batches: Batch[] = [];
  const ledger: StockLedgerEntry[] = [];
  const openingAt = new Date(todayStartIST.getTime() - (HISTORY_DAYS + 3) * DAY);

  for (const p of products) {
    const sold = (soldQty.get(p._id) ?? []).sort((a, b) => a.at.getTime() - b.at.getTime());
    const soldTotal = sold.reduce((s, x) => s + x.qty, 0);
    const finalQty = finalOnHand.get(p._id)!;
    const cost = costOf.get(p._id)!;
    const supplier = pick(suppliers);
    const events: Array<{ at: Date; delta: number; make: (balance: number) => StockLedgerEntry }> = [];

    if (soldTotal > 0) {
      const openingBatch: Batch = {
        _id: ulid(openingAt.getTime()), storeId: store._id, productId: p._id, batchNumber: `OPN-${p.sku.slice(-6)}`,
        expiryDate: new Date(openingAt.getTime() + (p.shelfLifeDays ?? 180) * DAY * 2), manufacturedDate: new Date(openingAt.getTime() - 5 * DAY),
        quantityReceived: soldTotal, quantityRemaining: 0, costPrice: cost, mrp: p.mrp, supplierId: supplier._id, receivedAt: openingAt,
        status: "depleted", createdAt: openingAt, updatedAt: now,
      };
      batches.push(openingBatch);
      events.push({ at: openingAt, delta: soldTotal, make: (bal) => ({ _id: ulid(openingAt.getTime()), storeId: store._id, productId: p._id, batchId: openingBatch._id, type: "receipt", quantityDelta: soldTotal, balanceAfter: bal, unitCost: cost, referenceType: "grn", referenceId: `OPENING-${p._id}`, performedBy: clerk._id, occurredAt: openingAt }) });
      for (const s of sold) {
        events.push({ at: s.at, delta: -s.qty, make: (bal) => ({ _id: ulid(s.at.getTime()), storeId: store._id, productId: p._id, batchId: openingBatch._id, type: "sale", quantityDelta: -s.qty, balanceAfter: bal, unitCost: cost, referenceType: "sale", referenceId: s.saleId, performedBy: s.cashierId, occurredAt: s.at }) });
      }
    }

    if (finalQty > 0) {
      const lots = finalQty > 20 && chance(0.5) ? 2 : 1;
      let left = finalQty;
      for (let i = 0; i < lots; i += 1) {
        const qty = i === lots - 1 ? left : Math.round(finalQty * between(0.3, 0.6));
        left -= qty;
        const receivedAt = new Date(now.getTime() - int(1, 25) * DAY);
        const life = p.shelfLifeDays ?? 180;
        // Perishables: some lots are close to (or past) expiry, which is what
        // populates the expiry radar and the markdown suggestions.
        let expiry = new Date(receivedAt.getTime() + life * DAY);
        if (p.isPerishable && chance(0.3)) expiry = new Date(now.getTime() + int(-2, 6) * DAY);
        else if (!p.isPerishable && chance(0.05)) expiry = new Date(now.getTime() + int(3, 25) * DAY);
        const batch: Batch = {
          _id: ulid(receivedAt.getTime()), storeId: store._id, productId: p._id, batchNumber: `L${receivedAt.toISOString().slice(2, 10).replace(/-/g, "")}-${i + 1}${int(10, 99)}`,
          expiryDate: expiry, manufacturedDate: new Date(receivedAt.getTime() - int(2, 20) * DAY), quantityReceived: qty, quantityRemaining: qty,
          costPrice: cost, mrp: p.mrp, supplierId: supplier._id, receivedAt, status: "active", createdAt: receivedAt, updatedAt: receivedAt,
        };
        batches.push(batch);
        events.push({ at: receivedAt, delta: qty, make: (bal) => ({ _id: ulid(receivedAt.getTime()), storeId: store._id, productId: p._id, batchId: batch._id, type: "receipt", quantityDelta: qty, balanceAfter: bal, unitCost: cost, referenceType: "grn", referenceId: `GRN-${batch._id}`, performedBy: clerk._id, occurredAt: receivedAt }) });
      }
    }

    // Chronological replay so every balanceAfter is the true running balance.
    // Receipts sort before sales at the same instant, so the balance never dips below zero.
    events.sort((a, b) => a.at.getTime() - b.at.getTime() || b.delta - a.delta);
    let balance = 0;
    for (const e of events) {
      balance += e.delta;
      ledger.push(e.make(balance));
    }

    const last = sold[sold.length - 1];
    inventory.push({
      _id: ulid(), storeId: store._id, productId: p._id, onHand: finalQty, reserved: 0,
      reorderLevel: p.isPerishable ? 12 : 8, reorderQuantity: p.isPerishable ? 24 : 48, safetyStock: 3, avgCostPrice: cost,
      lastCountedAt: new Date(now.getTime() - int(5, 40) * DAY), lastReceivedAt: new Date(now.getTime() - int(1, 25) * DAY), lastSoldAt: last?.at ?? null,
      createdAt: p.createdAt, updatedAt: now,
    });
  }
  await db.collection<Inventory>("inventory").insertMany(inventory);
  await db.collection<Batch>("batches").insertMany(batches);
  for (let i = 0; i < ledger.length; i += 5000) await db.collection<StockLedgerEntry>("stock_ledger").insertMany(ledger.slice(i, i + 5000), { ordered: false });
  log(`${inventory.length} inventory rows, ${batches.length} batches, ${ledger.length.toLocaleString("en-IN")} ledger entries`);

  // -- Customers: write back accumulated loyalty ---------------------------
  for (const c of customers) {
    const s = custState.get(c._id)!;
    c.loyaltyPoints = s.points;
    c.lifetimeSpend = paise(s.spend);
    c.visitCount = s.visits;
    c.loyaltyTier = tierForLifetimeSpend(paise(s.spend));
    c.lastSeenAt = s.last;
  }
  await db.collection<Customer>("customers").insertMany(customers);
  if (loyaltyEntries.length) await db.collection<LoyaltyLedgerEntry>("loyalty_ledger").insertMany(loyaltyEntries);
  log(`${customers.length} customers, ${loyaltyEntries.length.toLocaleString("en-IN")} loyalty ledger entries`);

  // -- Searches, including demand we could not meet -------------------------
  const searches = [];
  const misses = ["oat milk", "quinoa", "avocado", "kombucha", "greek yogurt", "almond butter", "gluten free bread", "tofu", "cold brew", "protein bar", "sourdough"];
  const hits = ["milk", "maggi", "atta", "bread", "amul butter", "chips", "coke", "toothpaste", "paneer", "rice", "tea", "biscuits", "curd", "ghee", "shampoo"];
  for (let i = 0; i < 1400; i += 1) {
    const at = new Date(now.getTime() - rand() * 14 * DAY);
    const miss = chance(0.14);
    const q = miss ? pick(misses) : pick(hits);
    searches.push({
      _id: ulid(at.getTime()), storeId: store._id, customerId: chance(0.4) ? pickCustomer()._id : null, deviceId: `dev_seed${int(1000, 9999)}`,
      query: q, normalizedQuery: q, resultCount: miss ? 0 : int(3, 24), clickedProductId: null, addedToCart: !miss && chance(0.55), searchedAt: at,
    });
  }
  await db.collection<{ _id: string }>("search_query_log").insertMany(searches);

  // -- Counters: continue the bill series after the seeded history ----------
  const fy = formatBillNumber(store.code, 0).split("/")[1];
  await db.collection<{ _id: string; value: number; updatedAt: Date }>("counters").insertMany([
    { _id: `bill:${store._id}:${fy}`, value: billSeq, updatedAt: now },
    { _id: `grn:${store._id}`, value: 0, updatedAt: now },
    { _id: "sku:global", value: skuSeq, updatedAt: now },
  ]);

  // -- Materialised rollup ---------------------------------------------------
  const days = await refreshDailyRollup({ storeId: store._id, fromDaysAgo: HISTORY_DAYS + 1 });
  log(`daily_sales_rollup materialised: ${days} days`);

  console.log(`\n\x1b[32mSeed complete in ${((Date.now() - started) / 1000).toFixed(1)} s\x1b[0m`);
  console.log(`\x1b[2mDemo logins are listed in README.md (section "Demo accounts").\x1b[0m\n`);
}

main()
  .catch((e) => {
    console.error("\n\x1b[31mSeed failed:\x1b[0m", e);
    if (e?.errInfo) console.error(JSON.stringify(e.errInfo, null, 2).slice(0, 3000));
    if (e?.writeErrors?.[0]?.err?.errInfo) console.error(JSON.stringify(e.writeErrors[0].err.errInfo, null, 2).slice(0, 3000));
    process.exitCode = 1;
  })
  .finally(() => closeClient());
