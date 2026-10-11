/** Shapes returned by the Aisle shopper API (apps/shop). Money is integer paise. */

export type StockState = "in_stock" | "low" | "out_of_stock";
export type DietaryMark = "veg" | "non_veg" | "vegan" | "egg";

export interface ShelfLocation {
  aisleCode: string;
  aisleName: string;
  shelfCode: string;
  bay: number;
  level: number;
  side: "left" | "right";
  directions: string;
  position: { x: number; y: number; rotationDeg: number };
  aisleSequence: number;
}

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
  dietaryMark: DietaryMark | null;
  mrp: number;
  price: number;
  discountPct: number;
  priceSince: string | null;
  stock: { state: StockState; available: number };
  location: ShelfLocation | null;
  isPerishable: boolean;
}

export interface Nutrition {
  energyKcal?: number;
  proteinG?: number;
  carbohydrateG?: number;
  ofWhichSugarsG?: number;
  fatG?: number;
  ofWhichSaturatesG?: number;
  fibreG?: number;
  sodiumMg?: number;
  nutriScore?: "a" | "b" | "c" | "d" | "e";
  novaGroup?: 1 | 2 | 3 | 4;
}

export interface ProductDetail extends ProductCard {
  description: string | null;
  ingredients: string | null;
  allergens: string[];
  nutrition: Nutrition | null;
  categoryPath: { id: string; name: string; slug: string }[];
  storageInstruction: string | null;
  priceHistory: { price: number; from: string; reason: string }[];
  similar: ProductCard[];
  attribution: { source: string; url: string } | null;
  nearestExpiry: string | null;
}

export interface Department {
  id: string;
  slug: string;
  name: string;
  icon?: string;
  color?: string;
  children: { id: string; slug: string; name: string; productCount: number }[];
}

export interface FloorAisle {
  id: string;
  code: string;
  name: string;
  position: { x: number; y: number; rotationDeg: number };
  lengthM: number;
  sequence: number;
  bays: number;
}

export interface StoreInfo {
  store: { id: string; code: string; name: string; address: { line1: string; line2?: string; city: string; pincode: string }; phone: string; openingHours: { day: number; open: string; close: string }[] };
  departments: Department[];
  floorPlan: { width: number; depth: number; aisles: FloorAisle[] };
}

export interface Offer {
  id: string;
  code: string;
  name: string;
  kind: string;
  scope: string;
  membersOnly: string | null;
  endsAt: string;
}

export interface HomeFeed {
  greetingName: string | null;
  offers: Offer[];
  deals: ProductCard[];
  popular: ProductCard[];
  buyAgain: (ProductCard & { timesBought: number })[];
  loyalty: { points: number; tier: string } | null;
}

export interface CartLine {
  productId: string;
  nameSnapshot: string;
  imageUrlSnapshot?: string;
  quantity: number;
  unitPriceSnapshot: number;
  card: ProductCard | null;
  livePrice: number;
  priceChanged: boolean;
  lineTotal: number;
}

export interface CartView {
  id: string;
  status: "active" | "handed_off" | "checked_out" | "abandoned" | "expired";
  lines: CartLine[];
  itemCount: number;
  unitCount: number;
  subtotal: number;
  estimatedTax: number;
  estimatedTotal: number;
  savings: number;
  route: { aisleCode: string; aisleName: string; count: number }[];
}

export interface CartQuote {
  total: number;
  tax: number;
  discounts: number;
  savings: number;
  promotions: { code: string; name: string; discount: number; description: string }[];
  nudges: { message: string; shortfall: number }[];
  warnings: string[];
  lineDiscounts: Record<string, number>;
}

export interface CartResponse {
  cart: CartView;
  quote: CartQuote | null;
}

export interface Customer {
  id: string;
  name: string | null;
  phone: string;
  email?: string | null;
  tier: string;
  points: number;
  lifetimeSpend?: number;
  visits?: number;
  memberSince?: string;
  dietaryMark?: DietaryMark | null;
}

export interface Profile {
  customer: Customer;
  tier: { current: string; next: string | null; remaining: number; progress: number };
  recentPoints: { id: string; type: string; points: number; at: string }[];
}

export interface OrderSummary {
  id: string;
  billNumber: string;
  completedAt: string | null;
  storeName: string;
  itemCount: number;
  grandTotal: number;
  savings: number;
  status: string;
  pointsEarned: number;
  thumbnails: string[];
  usedExpressCheckout: boolean;
}

export interface OrderDetail {
  id: string;
  billNumber: string;
  completedAt: string;
  status: string;
  storeName: string;
  items: { productId: string; name: string; quantity: number; unitPrice: number; mrp: number; lineTotal: number; discount: number; imageUrl: string | null }[];
  bags: number;
  subtotal: number;
  discounts: number;
  tax: number;
  roundOff: number;
  total: number;
  payments: { method: string; amount: number }[];
  pointsEarned: number;
  usedExpressCheckout: boolean;
}

export interface CheckoutCode {
  qr: string;
  expiresAt: string;
  itemCount: number;
  total: number;
  cartId: string;
  ttlSeconds: number;
}

export interface CartStatus {
  status: CartView["status"];
  saleId: string | null;
  bill: null | { id: string; billNumber: string; total: number; itemCount: number; savings: number; pointsEarned: number; paidWith: string[]; seconds: number | null };
}

export interface AisleSummary {
  code: string;
  name: string;
  sequence: number;
  productCount: number;
  categories: string[];
}

export interface AisleContents {
  aisle: { code: string; name: string };
  shelves: { shelfCode: string; bay: number; level: number; side: "left" | "right"; products: ProductCard[] }[];
}
