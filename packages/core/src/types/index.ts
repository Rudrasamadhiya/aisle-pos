/**
 * Domain model
 * ============
 *
 * The authoritative shape of every document in the database. `@aisle/db`
 * mirrors these as MongoDB `$jsonSchema` validators, so the types here and the
 * constraints in the database cannot drift apart.
 *
 * Modelling notes (the interesting DBMS decisions, and why):
 *
 * - **Money is `Paise`** (integer). Stored as BSON `long`. See `../money`.
 *
 * - **Sale line items are EMBEDDED, not referenced.** A bill is read, printed
 *   and audited as one unit; it is bounded (a trolley is tens of lines, not
 *   millions); and once closed it is immutable. Embedding makes a bill a
 *   single-document atomic read and removes the join a relational design would
 *   need. Analytics recovers the relational view with `$unwind`.
 *
 * - **Inventory is a separate document from the product.** Products are
 *   read-mostly and shared across stores; stock counters are write-hot and
 *   store-specific. Embedding stock inside a product would make every sale
 *   contend on the same document across every store.
 *
 * - **`stock_ledger` is append-only.** `inventory.onHand` is a derived cache;
 *   the ledger is the truth. Any discrepancy is resolvable by replaying it.
 *   This is the event-sourcing half of the design and what makes shrinkage
 *   investigable.
 *
 * - **Prices are effective-dated rows, never an in-place update.** A bill must
 *   be reproducible years later at the price that actually applied, which an
 *   overwritten field cannot do.
 */

import type { Paise } from "../money/index";

/** Every document carries these. `_id` is a string ULID, not an ObjectId. */
export interface BaseDoc {
  /**
   * ULID: 26 chars, Crockford base32, lexicographically sortable by creation
   * time. Chosen over ObjectId because it is URL-safe and readable in receipts
   * and logs, and over UUIDv4 because random ids destroy B-tree insert
   * locality on a write-heavy collection.
   */
  _id: string;
  createdAt: Date;
  updatedAt: Date;
}

/** Soft-deletable documents. Partial indexes exclude archived rows. */
export interface Archivable {
  archivedAt?: Date | null;
  archivedBy?: string | null;
}

// ---------------------------------------------------------------------------
// Organisation
// ---------------------------------------------------------------------------

export interface Store extends BaseDoc, Archivable {
  code: string; // "BLR-01" — unique, human-facing
  name: string;
  address: {
    line1: string;
    line2?: string;
    city: string;
    state: string;
    /** State code drives CGST+SGST vs IGST. */
    stateCode: string;
    pincode: string;
    country: string;
  };
  /** 15-char GST Identification Number, printed on every tax invoice. */
  gstin: string;
  phone: string;
  email?: string;
  timezone: string; // "Asia/Kolkata"
  /** Geo point for store locator. GeoJSON order is [lng, lat], not [lat, lng]. */
  location?: { type: "Point"; coordinates: [number, number] };
  /** Floor extent in metres, used by the shelf map and the 3D floor plan. */
  floorPlan?: { widthM: number; depthM: number };
  openingHours?: Array<{ day: 0 | 1 | 2 | 3 | 4 | 5 | 6; open: string; close: string }>;
  isActive: boolean;
}

export type StaffRole = "owner" | "admin" | "manager" | "cashier" | "stock_clerk" | "auditor";

export interface StaffUser extends BaseDoc, Archivable {
  storeIds: string[]; // a manager may cover several stores
  employeeCode: string;
  name: string;
  email: string;
  phone?: string;
  /** Argon2id. Never bcrypt here — Argon2id is the current OWASP recommendation. */
  passwordHash: string;
  /**
   * Separate short PIN for till actions (void a line, approve a discount).
   * Hashed too: a supervisor PIN is an authorisation credential.
   */
  tillPinHash?: string | null;
  roles: StaffRole[];
  /** Fine-grained grants layered on top of roles, e.g. "discount.approve". */
  permissions?: string[];
  lastLoginAt?: Date | null;
  failedLoginCount: number;
  lockedUntil?: Date | null;
  isActive: boolean;
}

// ---------------------------------------------------------------------------
// Catalogue
// ---------------------------------------------------------------------------

/**
 * Category tree stored as a materialised path (`/food/dairy/milk`).
 *
 * Chosen over parent-pointer recursion because the two queries that actually
 * matter — "everything under Dairy" and "breadcrumb for this node" — become a
 * single indexed prefix scan and a single string split, with no `$graphLookup`.
 */
export interface Category extends BaseDoc, Archivable {
  slug: string;
  name: string;
  parentId: string | null;
  path: string;
  depth: number;
  iconKey?: string;
  /** Tailwind-ish token name, resolved by the UI theme, not a raw hex. */
  colorToken?: string;
  displayOrder: number;
  isActive: boolean;
}

export interface Brand extends BaseDoc, Archivable {
  slug: string;
  name: string;
  logoUrl?: string;
  manufacturer?: string;
  countryOfOrigin?: string;
}

export interface Supplier extends BaseDoc, Archivable {
  code: string;
  name: string;
  gstin?: string;
  contactName?: string;
  phone: string;
  email?: string;
  address?: string;
  /** Lead time in days, used by the reorder suggestion engine. */
  leadTimeDays: number;
  paymentTermsDays: number;
  isActive: boolean;
}

/** Unit of measure. `piece` sells in integers; the rest can sell fractionally. */
export type UnitOfMeasure = "piece" | "kg" | "g" | "litre" | "ml" | "pack" | "dozen" | "metre";

/**
 * GST rate slabs applicable to grocery retail. Stored as the slab, not a raw
 * percentage, so a statutory rate change is a lookup-table edit rather than a
 * data migration across every product.
 */
export type GstSlab = "EXEMPT" | "GST_0" | "GST_5" | "GST_12" | "GST_18" | "GST_28";

export interface NutritionFacts {
  /** Basis for the figures below; almost always 100 g or 100 ml. */
  servingSizeG?: number;
  energyKcal?: number;
  proteinG?: number;
  carbohydrateG?: number;
  ofWhichSugarsG?: number;
  fatG?: number;
  ofWhichSaturatesG?: number;
  fibreG?: number;
  sodiumMg?: number;
  calciumMg?: number;
  ironMg?: number;
  /** Open Food Facts grade a..e — a recognisable at-a-glance badge. */
  nutriScore?: "a" | "b" | "c" | "d" | "e";
  /** NOVA ultra-processing group 1..4. */
  novaGroup?: 1 | 2 | 3 | 4;
}

export interface ProductImage {
  url: string;
  /** Mandatory: an unlabelled product photo is an accessibility failure. */
  alt: string;
  width?: number;
  height?: number;
  /** Tiny inline base64 LQIP, so cards never flash empty (protects CLS). */
  blurDataUrl?: string;
  isPrimary: boolean;
  source: "manual" | "open_food_facts" | "supplier";
}

export interface Product extends BaseDoc, Archivable {
  /**
   * GTIN-13 / GTIN-8 / GTIN-12 (EAN/UPC) — the barcode on the pack, digits
   * only. Unique and the primary scan key. Nullable because loose produce and
   * in-store bakery have no manufacturer barcode.
   */
  gtin: string | null;
  /** Internal SKU, always present. Scannable fallback for barcode-less goods. */
  sku: string;
  /** Extra barcodes that resolve to the same product (multipacks, reprints). */
  altBarcodes?: string[];

  name: string;
  /** Short name for the 40-column thermal receipt printer. */
  shortName?: string;
  description?: string;
  brandId?: string | null;
  categoryId: string;
  supplierIds?: string[];

  unitOfMeasure: UnitOfMeasure;
  /** Pack size in the base unit, e.g. 500 for a 500 ml carton. */
  netQuantity?: number;
  netQuantityUnit?: UnitOfMeasure;

  gstSlab: GstSlab;
  /** HSN code — mandatory on a GST invoice above the turnover threshold. */
  hsnCode?: string;

  /**
   * Maximum Retail Price printed on the pack. Indian law forbids selling
   * above it, so the pricing engine treats this as a hard ceiling.
   */
  mrp: Paise;

  images: ProductImage[];
  nutrition?: NutritionFacts | null;
  ingredients?: string;
  allergens?: string[];
  /** veg / non-veg / vegan marker — a primary filter for Indian shoppers. */
  dietaryMark?: "veg" | "non_veg" | "vegan" | "egg";
  isPerishable: boolean;
  /** Shelf life from manufacture; seeds expiry when a batch is received. */
  shelfLifeDays?: number;
  storageInstruction?: string;

  /** Loose goods priced by weight at the till scale. */
  soldByWeight: boolean;
  /** Age-restricted goods force a cashier prompt. */
  requiresAgeCheck?: boolean;

  /** Free-form spec sheet; kept open because catalogues are never uniform. */
  attributes?: Record<string, string | number | boolean>;

  /** Denormalised blob fed to the FULLTEXT index — see db/indexes. */
  searchText?: string;
  /** Hand-tuned synonyms so "atta" finds wheat flour. */
  searchKeywords?: string[];

  enrichment?: {
    source: "open_food_facts" | "manual";
    fetchedAt: Date;
    /** Confidence 0..1. Below the threshold we flag for human review. */
    confidence: number;
    /** Fields that came from the external source, so manual edits survive. */
    fieldsFromSource: string[];
  } | null;

  isActive: boolean;
}

/**
 * Effective-dated price. The current price is the row with the latest
 * `effectiveFrom` that is not in the future and not yet superseded.
 *
 * Append-only by design: an overwritten price makes a historical bill
 * irreproducible, which is both an audit failure and a dispute you cannot win.
 */
export interface ProductPrice extends BaseDoc {
  productId: string;
  /** null = chain-wide default; a store row overrides it. */
  storeId: string | null;
  /** Price actually charged, inclusive of GST (Indian retail convention). */
  sellingPrice: Paise;
  /** Weighted-average landed cost. Drives margin, and is never shown to shoppers. */
  costPrice?: Paise;
  mrp: Paise;
  effectiveFrom: Date;
  /** null = still in force. Set when a newer row supersedes this one. */
  effectiveTo: Date | null;
  reason: "initial" | "revision" | "promotion" | "clearance" | "cost_change" | "correction";
  changedBy: string;
  note?: string;
}

// ---------------------------------------------------------------------------
// Store geography — powers "which shelf is it on" and the 3D floor map
// ---------------------------------------------------------------------------

export interface Aisle extends BaseDoc {
  storeId: string;
  code: string; // "A3"
  name: string; // "Dairy & Chilled"
  /** Metres from the store origin; drives the 3D plan and walking directions. */
  position: { x: number; y: number; rotationDeg: number };
  lengthM: number;
  /** Order a shopper walks the aisles — used to sort a shopping list. */
  sequence: number;
}

export interface Shelf extends BaseDoc {
  storeId: string;
  aisleId: string;
  /** Human-readable location printed in the app: "A3-04-B". */
  code: string;
  /** Bay along the aisle, then level from the floor up. */
  bay: number;
  level: number;
  /** Which face of the aisle, so directions can say "on your left". */
  side: "left" | "right";
  capacityUnits?: number;
}

/**
 * Planogram: which product sits on which shelf. The join that answers
 * "where is the Amul milk?" in one indexed lookup.
 */
export interface Planogram extends BaseDoc {
  storeId: string;
  productId: string;
  shelfId: string;
  facings: number;
  isPrimaryLocation: boolean;
  assignedAt: Date;
  assignedBy: string;
}

// ---------------------------------------------------------------------------
// Inventory
// ---------------------------------------------------------------------------

export interface Inventory extends BaseDoc {
  storeId: string;
  productId: string;
  /** Units physically present. Derived from `stock_ledger`; the ledger wins. */
  onHand: number;
  /** Held by live shopper carts. `available = onHand - reserved`. */
  reserved: number;
  /** Reorder trigger and target. */
  reorderLevel: number;
  reorderQuantity: number;
  /** Below this, hide from shopper search rather than promise what we lack. */
  safetyStock: number;
  lastCountedAt?: Date | null;
  lastReceivedAt?: Date | null;
  lastSoldAt?: Date | null;
  /** Weighted average cost, recomputed on every receipt. */
  avgCostPrice?: Paise;
}

/**
 * A received lot with its own expiry and cost. Sales consume batches
 * first-expiry-first-out (FEFO), which is what food retail requires — FIFO by
 * receipt date would leave short-dated stock rotting on the shelf.
 */
export interface Batch extends BaseDoc {
  storeId: string;
  productId: string;
  batchNumber: string;
  expiryDate: Date | null;
  manufacturedDate?: Date | null;
  quantityReceived: number;
  quantityRemaining: number;
  costPrice: Paise;
  mrp: Paise;
  supplierId?: string;
  grnId?: string;
  receivedAt: Date;
  status: "active" | "depleted" | "expired" | "quarantined" | "recalled";
}

export type StockMovementType =
  | "receipt" // GRN from a supplier
  | "sale" // sold at the till
  | "sale_return" // customer returned goods
  | "wastage" // expired, damaged, spoiled
  | "adjustment" // cycle-count correction
  | "transfer_in"
  | "transfer_out"
  | "reservation" // held by a shopper cart
  | "release"; // reservation expired or cancelled

/**
 * Append-only movement log. Never updated, never deleted — a correction is a
 * new compensating entry. `balanceAfter` is written inside the same
 * transaction as the counter update, so the ledger is self-verifying.
 */
export interface StockLedgerEntry {
  _id: string;
  storeId: string;
  productId: string;
  batchId?: string | null;
  type: StockMovementType;
  /** Signed: negative for outbound. */
  quantityDelta: number;
  balanceAfter: number;
  unitCost?: Paise;
  /** What caused it — a sale id, GRN id, adjustment id. */
  referenceType: "sale" | "grn" | "adjustment" | "transfer" | "cart" | "wastage" | "return";
  referenceId: string;
  reason?: string;
  performedBy: string;
  occurredAt: Date;
}

// ---------------------------------------------------------------------------
// Shoppers
// ---------------------------------------------------------------------------

export type LoyaltyTier = "bronze" | "silver" | "gold" | "platinum";

export interface Customer extends BaseDoc, Archivable {
  /** E.164. The login identity and the loyalty key. */
  phone: string;
  name?: string;
  email?: string;
  dateOfBirth?: Date | null;
  /** Hashed OTP for the current login attempt; cleared on success. */
  otpHash?: string | null;
  otpExpiresAt?: Date | null;
  otpAttempts: number;

  loyaltyTier: LoyaltyTier;
  loyaltyPoints: number;
  lifetimeSpend: Paise;
  visitCount: number;
  homeStoreId?: string | null;

  /** Personalisation inputs, declared by the shopper rather than inferred. */
  preferences?: {
    dietaryMark?: Product["dietaryMark"];
    allergensToAvoid?: string[];
    favouriteCategoryIds?: string[];
  };

  /**
   * Explicit, timestamped consent. Marketing and personalisation are gated on
   * this — the correct default is off.
   */
  consent: {
    marketing: boolean;
    personalisation: boolean;
    updatedAt: Date;
  };

  lastSeenAt?: Date | null;
}

// ---------------------------------------------------------------------------
// Cart and the QR handoff
// ---------------------------------------------------------------------------

export interface CartLine {
  productId: string;
  /** Snapshotted at add-time so the UI can render instantly without lookups. */
  nameSnapshot: string;
  imageUrlSnapshot?: string;
  gtinSnapshot?: string | null;
  quantity: number;
  /** Price when added — compared against live price to warn on change. */
  unitPriceSnapshot: Paise;
  addedAt: Date;
  /** How the item entered the cart; feeds the scan-to-cart funnel chart. */
  addedVia: "search" | "scan" | "reorder" | "recommendation" | "manual";
  note?: string;
}

export type CartStatus = "active" | "handed_off" | "checked_out" | "abandoned" | "expired";

export interface Cart extends BaseDoc {
  storeId: string;
  /** null for a guest cart, which is allowed — login must not block shopping. */
  customerId: string | null;
  /** Anonymous device id, so a guest cart survives a refresh. */
  deviceId: string;
  status: CartStatus;
  lines: CartLine[];
  /** Server-computed, never trusted from the client. */
  subtotal: Paise;
  estimatedTax: Paise;
  estimatedTotal: Paise;
  itemCount: number;
  /** Set when the cashier pulls the cart in; prevents a second scan. */
  handedOffAt?: Date | null;
  handedOffToRegisterId?: string | null;
  saleId?: string | null;
  /**
   * TTL anchor. A Mongo TTL index on this field expires abandoned carts
   * automatically and releases their stock reservations — a scheduled job we
   * do not have to write or monitor.
   */
  expiresAt: Date;
  lastActivityAt: Date;
}

/**
 * The QR a shopper shows at the till.
 *
 * The QR encodes only this document's id plus an HMAC — never the cart
 * contents and never any personal data. So a photographed QR leaks nothing,
 * and the TTL index below makes a stolen one useless within minutes.
 */
export interface CartToken {
  _id: string;
  cartId: string;
  storeId: string;
  /** HMAC-SHA256 over `${_id}.${cartId}` keyed by CART_TOKEN_SECRET. */
  signature: string;
  /** Single-use: set on first redemption, so a screenshot cannot be replayed. */
  redeemedAt?: Date | null;
  redeemedByRegisterId?: string | null;
  createdAt: Date;
  /** TTL index target. */
  expiresAt: Date;
}

// ---------------------------------------------------------------------------
// Sales
// ---------------------------------------------------------------------------

/**
 * A line on a closed bill. Every descriptive field is SNAPSHOTTED rather than
 * referenced: a reprint must show what the customer was charged, even after
 * the product has been renamed, repriced, recategorised or delisted.
 */
export interface SaleItem {
  lineNo: number;
  productId: string;
  gtin: string | null;
  sku: string;
  name: string;
  categoryId: string;
  brandName?: string;
  hsnCode?: string;

  quantity: number;
  unitOfMeasure: UnitOfMeasure;
  unitPrice: Paise;
  mrp: Paise;

  /** Line-level discount plus its share of any bill-level discount. */
  discount: Paise;
  discountReason?: string;
  promotionIds?: string[];

  /** Pre-tax value. GST-inclusive pricing means this is backed out of the price. */
  taxableValue: Paise;
  gstSlab: GstSlab;
  gstRate: number;
  cgst: Paise;
  sgst: Paise;
  igst: Paise;
  /** taxableValue + cgst + sgst + igst - discount */
  lineTotal: Paise;

  /** Which batch was consumed, for recalls and FEFO verification. */
  batchId?: string | null;
  expiryDate?: Date | null;

  /** How the item reached the bill. Measures the QR feature's real impact. */
  capturedVia: "qr_handoff" | "scan" | "manual" | "lookup";
  voided: boolean;
  voidedBy?: string | null;
  voidReason?: string | null;
}

export type PaymentMethod = "cash" | "upi" | "card" | "wallet" | "loyalty_points" | "store_credit";

export interface PaymentTender {
  method: PaymentMethod;
  amount: Paise;
  /** Cash only: what the customer handed over, and what went back. */
  tendered?: Paise;
  change?: Paise;
  /** Gateway / UPI reference, for reconciliation against the settlement file. */
  reference?: string;
  /** Last 4 digits only — storing a full PAN is a PCI-DSS violation. */
  cardLast4?: string;
  cardNetwork?: string;
  upiVpa?: string;
  status: "pending" | "authorised" | "captured" | "failed" | "refunded";
  processedAt: Date;
  providerPayload?: Record<string, unknown>;
}

export type SaleStatus = "draft" | "held" | "completed" | "voided" | "partially_refunded" | "refunded";

export interface Sale extends BaseDoc {
  /** Per-store, per-financial-year sequence: "BLR-01/2526/000123". */
  billNumber: string;
  storeId: string;
  registerId: string;
  shiftId: string;
  cashierId: string;
  customerId: string | null;
  cartId: string | null;

  status: SaleStatus;
  items: SaleItem[];

  /** Sum of line taxable values before any discount. */
  grossSubtotal: Paise;
  itemDiscountTotal: Paise;
  billDiscountTotal: Paise;
  /** Proof of correctness: must equal the sum of per-line components. */
  taxableTotal: Paise;
  cgstTotal: Paise;
  sgstTotal: Paise;
  igstTotal: Paise;
  taxTotal: Paise;
  /** Cash rounding to the nearest 50 paise; printed on the receipt. */
  roundOff: Paise;
  grandTotal: Paise;

  payments: PaymentTender[];
  amountPaid: Paise;
  /** grandTotal - amountPaid. Non-zero only while a bill is held. */
  amountDue: Paise;

  /** Bag charges are a separate taxable line in Indian retail. */
  bagCount?: number;
  bagCharge?: Paise;

  loyalty?: {
    pointsEarned: number;
    pointsRedeemed: number;
    redemptionValue: Paise;
    tierAtSale: LoyaltyTier;
  } | null;

  /** Measures the headline feature: how much of the bill skipped scanning. */
  qrHandoff?: {
    cartTokenId: string;
    itemsFromCart: number;
    itemsAddedAtTill: number;
    secondsSaved: number;
  } | null;

  invoice?: {
    gstin: string;
    placeOfSupply: string;
    /** Intra-state -> CGST+SGST; inter-state -> IGST. */
    isInterState: boolean;
    irn?: string;
  };

  completedAt?: Date | null;
  voidedAt?: Date | null;
  voidedBy?: string | null;
  voidReason?: string | null;
  /** Wall-clock seconds at the till — the KPI the QR feature exists to cut. */
  checkoutDurationSeconds?: number;
  notes?: string;
}

export interface SaleReturn extends BaseDoc {
  returnNumber: string;
  saleId: string;
  billNumber: string;
  storeId: string;
  registerId: string;
  processedBy: string;
  customerId: string | null;
  lines: Array<{
    saleLineNo: number;
    productId: string;
    quantity: number;
    refundAmount: Paise;
    reason: "damaged" | "expired" | "wrong_item" | "customer_changed_mind" | "quality" | "other";
    /** Damaged goods go to wastage, not back on the shelf. */
    restock: boolean;
    batchId?: string | null;
  }>;
  refundTotal: Paise;
  refundMethod: PaymentMethod;
  refundReference?: string;
  status: "pending" | "approved" | "completed" | "rejected";
  approvedBy?: string | null;
  completedAt?: Date | null;
  note?: string;
}

// ---------------------------------------------------------------------------
// Till operations
// ---------------------------------------------------------------------------

export interface Register extends BaseDoc {
  storeId: string;
  code: string; // "TILL-1"
  name: string;
  /** Pinned device fingerprint, so a bill cannot be rung up from anywhere. */
  deviceFingerprint?: string | null;
  /** Thermal printer target; null falls back to a browser print dialog. */
  printerName?: string | null;
  isActive: boolean;
  currentShiftId?: string | null;
}

/**
 * A cashier's session at a register. Cash reconciliation lives here: opening
 * float, expected close (computed from sales), declared close (counted by
 * hand), and the variance between them — the number a loss-prevention
 * manager actually reads.
 */
export interface Shift extends BaseDoc {
  storeId: string;
  registerId: string;
  cashierId: string;
  openedAt: Date;
  closedAt?: Date | null;
  openingFloat: Paise;
  /** Mid-shift drawer movements. */
  cashIn: Paise;
  cashOut: Paise;
  expectedCash: Paise;
  declaredCash?: Paise | null;
  /** declaredCash - expectedCash. Negative is a shortage. */
  variance?: Paise | null;
  salesCount: number;
  salesTotal: Paise;
  /** Watched for till abuse. */
  voidCount: number;
  returnCount: number;
  status: "open" | "closed" | "reconciled";
  closedBy?: string | null;
  note?: string;
}

// ---------------------------------------------------------------------------
// Promotions and loyalty
// ---------------------------------------------------------------------------

export type PromotionKind =
  | "percentage_off"
  | "flat_off"
  | "buy_x_get_y"
  | "bundle_price"
  | "threshold_discount";

export interface Promotion extends BaseDoc, Archivable {
  code: string;
  name: string;
  description?: string;
  kind: PromotionKind;
  /** null = every store. */
  storeIds: string[] | null;
  /** What the promotion applies to. Empty arrays mean "no restriction". */
  scope: {
    productIds?: string[];
    categoryIds?: string[];
    brandIds?: string[];
    minBillValue?: Paise;
    minQuantity?: number;
  };
  benefit: {
    percentOff?: number;
    flatOff?: Paise;
    buyQuantity?: number;
    getQuantity?: number;
    bundlePrice?: Paise;
    /** Caps a percentage discount, so 50% off never means 50% of a trolley. */
    maxDiscount?: Paise;
  };
  /** Does it stack with others, and in what order. */
  stackable: boolean;
  priority: number;
  validFrom: Date;
  validTo: Date;
  /** Usage caps, enforced inside the checkout transaction. */
  usageLimitTotal?: number | null;
  usageLimitPerCustomer?: number | null;
  usageCount: number;
  requiresLoyaltyTier?: LoyaltyTier | null;
  isActive: boolean;
}

/**
 * Double-entry loyalty ledger. Balance is the sum of entries, so the
 * `customers.loyaltyPoints` counter is a cache that can always be rebuilt —
 * the same pattern as stock.
 */
export interface LoyaltyLedgerEntry {
  _id: string;
  customerId: string;
  storeId: string;
  type: "earn" | "redeem" | "expire" | "adjust" | "reversal";
  points: number; // signed
  balanceAfter: number;
  saleId?: string | null;
  /** Points expire; a TTL-style sweep uses this. */
  expiresAt?: Date | null;
  reason?: string;
  performedBy?: string | null;
  occurredAt: Date;
}

// ---------------------------------------------------------------------------
// Procurement
// ---------------------------------------------------------------------------

export interface PurchaseOrder extends BaseDoc {
  poNumber: string;
  storeId: string;
  supplierId: string;
  status: "draft" | "sent" | "partially_received" | "received" | "cancelled";
  lines: Array<{
    productId: string;
    quantityOrdered: number;
    quantityReceived: number;
    unitCost: Paise;
    lineTotal: Paise;
  }>;
  subtotal: Paise;
  taxTotal: Paise;
  total: Paise;
  expectedAt?: Date | null;
  createdBy: string;
  approvedBy?: string | null;
  sentAt?: Date | null;
  note?: string;
}

/** Goods Receipt Note — the document that actually increases stock. */
export interface GoodsReceipt extends BaseDoc {
  grnNumber: string;
  storeId: string;
  supplierId: string;
  purchaseOrderId?: string | null;
  invoiceNumber?: string;
  invoiceDate?: Date | null;
  lines: Array<{
    productId: string;
    batchNumber: string;
    expiryDate: Date | null;
    quantity: number;
    unitCost: Paise;
    mrp: Paise;
    lineTotal: Paise;
  }>;
  subtotal: Paise;
  taxTotal: Paise;
  total: Paise;
  receivedBy: string;
  receivedAt: Date;
  status: "draft" | "posted" | "cancelled";
}

export interface StockCount extends BaseDoc {
  countNumber: string;
  storeId: string;
  /** Full store count vs a rolling cycle count of a few aisles. */
  kind: "full" | "cycle" | "spot";
  scope?: { aisleIds?: string[]; categoryIds?: string[] };
  lines: Array<{
    productId: string;
    systemQuantity: number;
    countedQuantity: number;
    /** counted - system. Negative is shrinkage. */
    variance: number;
    varianceValue: Paise;
    recounted: boolean;
  }>;
  totalVarianceValue: Paise;
  status: "in_progress" | "pending_approval" | "approved" | "cancelled";
  countedBy: string[];
  approvedBy?: string | null;
  startedAt: Date;
  completedAt?: Date | null;
}

// ---------------------------------------------------------------------------
// Operational / analytical support
// ---------------------------------------------------------------------------

/**
 * Cache of Open Food Facts lookups, with a TTL index. Keeps the catalogue
 * importer idempotent and polite to a free community API we do not own.
 */
export interface EnrichmentCacheEntry {
  _id: string; // the barcode
  payload: Record<string, unknown>;
  source: "open_food_facts";
  status: "found" | "not_found" | "error";
  fetchedAt: Date;
  expiresAt: Date;
}

/**
 * Every shopper search. Drives the admin "searched but not found" report —
 * the single highest-value signal a grocery buyer can get, because it is
 * literally a list of demand the store failed to meet.
 */
export interface SearchQueryLog {
  _id: string;
  storeId: string;
  customerId?: string | null;
  deviceId: string;
  query: string;
  normalizedQuery: string;
  resultCount: number;
  /** Did the shopper click anything? Zero clicks on results is also a signal. */
  clickedProductId?: string | null;
  addedToCart: boolean;
  searchedAt: Date;
}

export interface AuditLogEntry {
  _id: string;
  storeId?: string | null;
  actorId: string;
  actorRole: StaffRole | "system" | "customer";
  action: string; // "product.price.update"
  entityType: string;
  entityId: string;
  /** Only changed fields, so the log stays readable and small. */
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
  ipAddress?: string;
  userAgent?: string;
  occurredAt: Date;
}

/**
 * Pre-aggregated daily rollup, written by a `$merge` pipeline.
 *
 * Scanning every sale to draw a 90-day revenue chart is the thing that makes
 * dashboards slow. This collection is the materialised view that makes the
 * admin portal open instantly regardless of history size.
 */
export interface DailySalesRollup {
  /** `${storeId}:${YYYY-MM-DD}` — deterministic, so `$merge` is idempotent. */
  _id: string;
  storeId: string;
  date: string;
  billCount: number;
  itemCount: number;
  grossSales: Paise;
  discountTotal: Paise;
  taxTotal: Paise;
  netSales: Paise;
  /** netSales / billCount — the retail "basket size" KPI. */
  averageBasketValue: Paise;
  averageBasketSize: number;
  paymentMix: Partial<Record<PaymentMethod, Paise>>;
  qrHandoffBillCount: number;
  averageCheckoutSeconds: number;
  uniqueCustomers: number;
  newCustomers: number;
  voidCount: number;
  returnTotal: Paise;
  computedAt: Date;
}

/** Collection names in one place, so a typo is a compile error. */
export const COLLECTIONS = {
  stores: "stores",
  staffUsers: "staff_users",
  categories: "categories",
  brands: "brands",
  suppliers: "suppliers",
  products: "products",
  productPrices: "product_prices",
  aisles: "aisles",
  shelves: "shelves",
  planograms: "planograms",
  inventory: "inventory",
  batches: "batches",
  stockLedger: "stock_ledger",
  customers: "customers",
  carts: "carts",
  cartTokens: "cart_tokens",
  sales: "sales",
  saleReturns: "sale_returns",
  registers: "registers",
  shifts: "shifts",
  promotions: "promotions",
  loyaltyLedger: "loyalty_ledger",
  purchaseOrders: "purchase_orders",
  goodsReceipts: "goods_receipts",
  stockCounts: "stock_counts",
  enrichmentCache: "enrichment_cache",
  searchQueryLog: "search_query_log",
  auditLog: "audit_log",
  dailySalesRollup: "daily_sales_rollup",
  productRequests: "product_requests",
} as const;

export type CollectionName = (typeof COLLECTIONS)[keyof typeof COLLECTIONS];

// ---------------------------------------------------------------------------
// Product requests — the manager's approval queue
// ---------------------------------------------------------------------------

/**
 * A product a cashier or stock clerk wants added. It is NOT a product yet:
 * it sits in this queue until a manager verifies the details, sets the
 * price and category, and approves it — at which point a real `products`
 * document is created. Keeping proposals in their own collection means an
 * unverified name, price or photo can never reach a shelf label or a bill.
 */
export interface ProductRequest extends BaseDoc {
  storeId: string;
  gtin: string;
  status: "pending" | "approved" | "rejected";
  submittedBy: string;
  submittedByName: string;
  submittedByRole: StaffRole;
  /** Where the details came from. */
  source: "open_food_facts" | "manual";
  /** Proposed product fields; the manager may edit any of them on approval. */
  draft: {
    name: string;
    brandName?: string | null;
    categoryId?: string | null;
    imageUrl?: string | null;
    netQuantity?: number | null;
    netQuantityUnit?: UnitOfMeasure | null;
    gstSlab?: GstSlab | null;
    hsnCode?: string | null;
    mrp?: Paise | null;
    sellingPrice?: Paise | null;
    nutrition?: NutritionFacts | null;
    ingredients?: string | null;
    allergens?: string[];
    dietaryMark?: Product["dietaryMark"] | null;
    sourceCategories?: string[];
  };
  enrichmentConfidence: number | null;
  fieldsFromSource: string[];
  note?: string | null;
  reviewedBy?: string | null;
  reviewedByName?: string | null;
  reviewedAt?: Date | null;
  reviewNote?: string | null;
  /** The product created on approval. */
  productId?: string | null;
}
