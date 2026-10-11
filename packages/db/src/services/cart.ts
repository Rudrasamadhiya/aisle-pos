/**
 * Shopper cart
 * ============
 *
 * The phone cart mirrors the physical trolley. It is keyed by an anonymous
 * device id so shopping never requires a login; signing in later simply
 * attaches the customer id.
 *
 * Totals are ALWAYS recomputed on the server from live prices — the client
 * sends product ids and quantities, never amounts. A cart document is
 * therefore always internally consistent, whatever the client claims.
 *
 * Stock is deliberately NOT reserved when a shopper adds to the cart: the
 * shopper is standing in the aisle holding the item, so the shelf is the
 * reservation. Reserving would show items as "out of stock" while they sit
 * in trolleys and on shelves at the same time.
 */
import {
  ZERO,
  encodeCartToken,
  estimateCartTotals,
  ulid,
  type Cart,
  type CartLine,
  type CartToken,
  type Paise,
  type Product,
} from "@aisle/core";
import { col } from "../client";
import { DomainError, invalid, notFound } from "../errors";
import { resolvePrices, toCards, type ProductCard } from "./catalog";

const CART_IDLE_HOURS = 6;
const MAX_LINES = 200;
const MAX_QTY = 99;

export interface CartView {
  id: string;
  status: Cart["status"];
  lines: Array<CartLine & { card: ProductCard | null; priceChanged: boolean; livePrice: Paise; lineTotal: Paise }>;
  itemCount: number;
  unitCount: number;
  subtotal: Paise;
  estimatedTax: Paise;
  estimatedTotal: Paise;
  savings: Paise;
  /** Aisles to visit, in walking order — turns the cart into a route. */
  route: Array<{ aisleCode: string; aisleName: string; count: number }>;
  updatedAt: Date;
}

async function toView(cart: Cart): Promise<CartView> {
  const products = await col<Product>("products");
  const rows = await products.find({ _id: { $in: cart.lines.map((l) => l.productId) } }).toArray();
  const cards = new Map((await toCards(cart.storeId, rows)).map((c) => [c.id, c]));

  let savings = ZERO as number;
  const lines = cart.lines.map((l) => {
    const card = cards.get(l.productId) ?? null;
    const livePrice = (card?.price ?? l.unitPriceSnapshot) as Paise;
    if (card) savings += Math.max(0, (card.mrp - livePrice) * l.quantity);
    return { ...l, card, livePrice, priceChanged: livePrice !== l.unitPriceSnapshot, lineTotal: Math.round(livePrice * l.quantity) as Paise };
  });

  const routeMap = new Map<string, { aisleCode: string; aisleName: string; count: number; seq: number }>();
  for (const l of lines) {
    const loc = l.card?.location;
    if (!loc) continue;
    const r = routeMap.get(loc.aisleCode) ?? { aisleCode: loc.aisleCode, aisleName: loc.aisleName, count: 0, seq: loc.aisleSequence };
    r.count += 1;
    routeMap.set(loc.aisleCode, r);
  }

  return {
    id: cart._id,
    status: cart.status,
    lines,
    itemCount: cart.itemCount,
    unitCount: cart.lines.reduce((s, l) => s + l.quantity, 0),
    subtotal: cart.subtotal,
    estimatedTax: cart.estimatedTax,
    estimatedTotal: cart.estimatedTotal,
    savings: Math.round(savings) as Paise,
    route: [...routeMap.values()].sort((a, b) => a.seq - b.seq).map(({ seq: _s, ...r }) => r),
    updatedAt: cart.updatedAt,
  };
}

export async function getOrCreateCart(storeId: string, deviceId: string, customerId: string | null = null): Promise<CartView> {
  if (!/^[A-Za-z0-9_-]{8,80}$/.test(deviceId)) throw invalid("Invalid device id");
  const carts = await col<Cart>("carts");
  const now = new Date();

  // A signed-in shopper's cart follows them across devices.
  let cart = customerId ? await carts.findOne({ customerId, storeId, status: "active" }, { sort: { updatedAt: -1 } }) : null;
  cart ??= await carts.findOne({ deviceId, storeId, status: "active" });

  if (cart) {
    if (customerId && !cart.customerId) {
      await carts.updateOne({ _id: cart._id }, { $set: { customerId, updatedAt: now } });
      cart.customerId = customerId;
    }
    return toView(cart);
  }

  const fresh: Cart = {
    _id: ulid(),
    storeId,
    customerId,
    deviceId,
    status: "active",
    lines: [],
    subtotal: ZERO,
    estimatedTax: ZERO,
    estimatedTotal: ZERO,
    itemCount: 0,
    handedOffAt: null,
    saleId: null,
    expiresAt: new Date(now.getTime() + CART_IDLE_HOURS * 3_600_000),
    lastActivityAt: now,
    createdAt: now,
    updatedAt: now,
  };
  await carts.insertOne(fresh);
  return toView(fresh);
}

async function loadOwnedCart(cartId: string, deviceId: string, customerId: string | null): Promise<Cart> {
  const carts = await col<Cart>("carts");
  const cart = await carts.findOne({ _id: cartId });
  if (!cart) throw notFound("Cart");
  // Ownership: same device, or the signed-in owner. A guessed cart id is useless.
  if (cart.deviceId !== deviceId && (!customerId || cart.customerId !== customerId)) throw notFound("Cart");
  if (cart.status === "checked_out") throw new DomainError("cart_closed", "This cart has been paid for. Start a new one.", 409);
  return cart;
}

/**
 * Set a line's quantity (0 removes it). Idempotent by design: "set to 3" can
 * be retried safely, unlike "add 1", which double-counts on a flaky network.
 */
export async function setCartLine(input: {
  cartId: string;
  deviceId: string;
  customerId?: string | null;
  productId: string;
  quantity: number;
  via?: CartLine["addedVia"];
}): Promise<CartView> {
  const qty = Number(input.quantity);
  if (!Number.isFinite(qty) || qty < 0 || qty > MAX_QTY) throw invalid(`Quantity must be between 0 and ${MAX_QTY}`);

  const cart = await loadOwnedCart(input.cartId, input.deviceId, input.customerId ?? null);
  const products = await col<Product>("products");

  let lines = [...cart.lines];
  const idx = lines.findIndex((l) => l.productId === input.productId);

  if (qty === 0) {
    lines = lines.filter((l) => l.productId !== input.productId);
  } else {
    const product = await products.findOne({ _id: input.productId, isActive: true, archivedAt: null });
    if (!product) throw notFound("Product");
    if (product.unitOfMeasure === "piece" && !Number.isInteger(qty)) throw invalid("Whole numbers only for this item");
    const price = (await resolvePrices(cart.storeId, [product._id])).get(product._id);
    const unitPrice = (price?.sellingPrice ?? product.mrp) as Paise;
    const img = product.images.find((i) => i.isPrimary) ?? product.images[0];

    if (idx >= 0) {
      lines[idx] = { ...lines[idx]!, quantity: qty, unitPriceSnapshot: unitPrice };
    } else {
      if (lines.length >= MAX_LINES) throw invalid(`A cart can hold at most ${MAX_LINES} different items`);
      lines.unshift({
        productId: product._id,
        nameSnapshot: product.name,
        ...(img ? { imageUrlSnapshot: img.url } : {}),
        gtinSnapshot: product.gtin,
        quantity: qty,
        unitPriceSnapshot: unitPrice,
        addedAt: new Date(),
        addedVia: input.via ?? "manual",
      });
    }
  }

  // Recompute from live prices, with the GST slab from the product.
  const productRows = await products.find({ _id: { $in: lines.map((l) => l.productId) } }, { projection: { gstSlab: 1 } }).toArray();
  const slabs = new Map(productRows.map((p) => [p._id, p.gstSlab]));
  const totals = estimateCartTotals(lines.map((l) => ({ unitPrice: l.unitPriceSnapshot, quantity: l.quantity, gstSlab: slabs.get(l.productId) ?? "GST_18" })));

  const now = new Date();
  const carts = await col<Cart>("carts");
  const updated = await carts.findOneAndUpdate(
    // Optimistic concurrency: only apply if nobody changed the cart since we
    // read it (two phones on one account, or a double-tap).
    { _id: cart._id, updatedAt: cart.updatedAt },
    {
      $set: {
        lines,
        subtotal: totals.subtotal,
        estimatedTax: totals.estimatedTax,
        estimatedTotal: totals.estimatedTotal,
        itemCount: totals.itemCount,
        status: "active",
        lastActivityAt: now,
        expiresAt: new Date(now.getTime() + CART_IDLE_HOURS * 3_600_000),
        updatedAt: now,
      },
    },
    { returnDocument: "after" },
  );
  if (!updated) {
    // Lost the race: re-read and re-apply once.
    return setCartLine(input);
  }

  // Close the analytics loop: this search led to an add-to-cart.
  if (qty > 0 && input.via === "search") {
    const logs = await col("searchQueryLog");
    await logs
      .findOneAndUpdate(
        { deviceId: input.deviceId, searchedAt: { $gte: new Date(Date.now() - 15 * 60_000) } },
        { $set: { addedToCart: true, clickedProductId: input.productId } },
        { sort: { searchedAt: -1 } },
      )
      .catch(() => undefined);
  }

  return toView(updated);
}

export async function clearCart(cartId: string, deviceId: string, customerId: string | null): Promise<CartView> {
  const cart = await loadOwnedCart(cartId, deviceId, customerId);
  const carts = await col<Cart>("carts");
  const updated = await carts.findOneAndUpdate(
    { _id: cart._id },
    { $set: { lines: [], subtotal: ZERO, estimatedTax: ZERO, estimatedTotal: ZERO, itemCount: 0, status: "active", updatedAt: new Date() } },
    { returnDocument: "after" },
  );
  return toView(updated!);
}

/**
 * Issue the express-checkout QR. Any earlier unredeemed code for this cart is
 * revoked first, so only the code currently on the shopper's screen works.
 */
export async function issueCartToken(cartId: string, deviceId: string, customerId: string | null): Promise<{ qr: string; expiresAt: Date; itemCount: number; total: Paise }> {
  const cart = await loadOwnedCart(cartId, deviceId, customerId);
  if (cart.lines.length === 0) throw invalid("Add something to your cart first");

  const secret = process.env.CART_TOKEN_SECRET ?? "";
  const ttl = Number(process.env.CART_TOKEN_TTL_SECONDS ?? 300);
  const tokens = await col<CartToken>("cartTokens");
  const now = new Date();
  const expiresAt = new Date(now.getTime() + ttl * 1000);

  await tokens.deleteMany({ cartId, redeemedAt: null });
  const tokenId = ulid();
  const qr = encodeCartToken({ tokenId, cartId, storeId: cart.storeId, expiresAt: Math.floor(expiresAt.getTime() / 1000) }, secret);
  await tokens.insertOne({
    _id: tokenId,
    cartId,
    storeId: cart.storeId,
    signature: qr.slice(qr.lastIndexOf(".") + 1),
    redeemedAt: null,
    redeemedByRegisterId: null,
    createdAt: now,
    expiresAt,
  });

  // If the till already pulled this cart in and the shopper added more, it is
  // active again and needs a fresh scan.
  const carts = await col<Cart>("carts");
  await carts.updateOne({ _id: cartId, status: "handed_off" }, { $set: { status: "active", updatedAt: now } });

  return { qr, expiresAt, itemCount: cart.itemCount, total: cart.estimatedTotal };
}

/** Polled by the shopper's QR screen to flip to "Scanned — pay at the counter". */
export async function cartStatus(cartId: string, deviceId: string, customerId: string | null) {
  const cart = await loadOwnedCart(cartId, deviceId, customerId).catch((e) => {
    // A checked-out cart is a success state for this screen, not an error.
    if (e instanceof DomainError && e.code === "cart_closed") return null;
    throw e;
  });
  if (cart) return { status: cart.status, saleId: cart.saleId ?? null };
  const carts = await col<Cart>("carts");
  const closed = await carts.findOne({ _id: cartId }, { projection: { status: 1, saleId: 1 } });
  return { status: closed?.status ?? "checked_out", saleId: closed?.saleId ?? null };
}

/** Re-fill the cart from a past order — the "buy again" button. */
export async function reorderIntoCart(input: { cartId: string; deviceId: string; customerId: string; saleId: string }): Promise<CartView> {
  const sales = await col("sales");
  const sale = await sales.findOne({ _id: input.saleId, customerId: input.customerId });
  if (!sale) throw notFound("Order");
  let view: CartView | null = null;
  for (const item of (sale.items as Array<{ productId: string; quantity: number }>).filter((i) => !i.productId.startsWith("__"))) {
    try {
      view = await setCartLine({ cartId: input.cartId, deviceId: input.deviceId, customerId: input.customerId, productId: item.productId, quantity: item.quantity, via: "reorder" });
    } catch {
      // Skip products that are no longer sold; reorder the rest.
    }
  }
  return view ?? getOrCreateCart((sale.storeId as string), input.deviceId, input.customerId);
}
