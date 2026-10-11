/**
 * Cart handoff tokens
 * ===================
 *
 * The shopper's phone shows a QR; the cashier scans it; the cart lands on the
 * bill. The QR therefore carries authority — whoever presents it gets that
 * cart billed — so it is treated as a credential:
 *
 *  - **It carries no data.** Only an opaque token id and a MAC. No cart
 *    contents, no phone number, no name. A photographed QR leaks nothing.
 *  - **It is signed** with HMAC-SHA256 under a dedicated secret, so a token
 *    cannot be forged or have its cart id swapped.
 *  - **It is short-lived** (minutes) via a Mongo TTL index on `expiresAt`.
 *  - **It is single-use**: redemption is an atomic conditional update
 *    (`redeemedAt: null` -> now), so two tills scanning the same screenshot
 *    cannot both win. That guarantee lives in the database, not here.
 *
 * Verification uses `timingSafeEqual`. A plain `===` on a MAC leaks, through
 * response timing, how many leading bytes matched — enough to forge a
 * signature byte-by-byte given enough attempts.
 */

import { createHmac, timingSafeEqual } from "node:crypto";

export const CART_TOKEN_PREFIX = "AISLE-CART:";

export interface CartTokenClaims {
  /** The `cart_tokens._id` this QR refers to. */
  tokenId: string;
  cartId: string;
  storeId: string;
  /** Unix seconds. Checked here as a fast reject; the TTL index is the backstop. */
  expiresAt: number;
}

function sign(secret: string, payload: string): string {
  return createHmac("sha256", secret).update(payload).digest("base64url");
}

function assertSecret(secret: string): void {
  if (!secret || secret.length < 32) {
    throw new Error(
      "CART_TOKEN_SECRET must be at least 32 characters. Generate one with: " +
        `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`,
    );
  }
}

/** The bytes covered by the MAC. Field order is fixed; never reorder. */
const canonical = (c: CartTokenClaims): string =>
  `v1.${c.tokenId}.${c.cartId}.${c.storeId}.${c.expiresAt}`;

/**
 * Produce the string that goes into the QR.
 *
 * Format: `AISLE-CART:<base64url(claims)>.<mac>`. The claims ride along so the
 * till can reject an expired or wrong-store token without a database read,
 * which matters when a queue is forming. They are authenticated, not secret.
 */
export function encodeCartToken(claims: CartTokenClaims, secret: string): string {
  assertSecret(secret);
  const body = Buffer.from(JSON.stringify(claims)).toString("base64url");
  const mac = sign(secret, canonical(claims));
  return `${CART_TOKEN_PREFIX}${body}.${mac}`;
}

export type CartTokenVerification =
  | { ok: true; claims: CartTokenClaims }
  | {
      ok: false;
      reason: "malformed" | "bad_signature" | "expired" | "wrong_store";
      message: string;
    };

export function verifyCartToken(
  raw: string,
  secret: string,
  opts: { expectedStoreId?: string; now?: number } = {},
): CartTokenVerification {
  assertSecret(secret);
  const trimmed = raw.trim();
  const value = trimmed.startsWith(CART_TOKEN_PREFIX)
    ? trimmed.slice(CART_TOKEN_PREFIX.length)
    : trimmed;

  const dot = value.lastIndexOf(".");
  if (dot <= 0) {
    return { ok: false, reason: "malformed", message: "This is not an Aisle cart code." };
  }

  const body = value.slice(0, dot);
  const mac = value.slice(dot + 1);

  let claims: CartTokenClaims;
  try {
    const parsed: unknown = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      typeof (parsed as CartTokenClaims).tokenId !== "string" ||
      typeof (parsed as CartTokenClaims).cartId !== "string" ||
      typeof (parsed as CartTokenClaims).storeId !== "string" ||
      typeof (parsed as CartTokenClaims).expiresAt !== "number"
    ) {
      return { ok: false, reason: "malformed", message: "This cart code is damaged. Ask the shopper to refresh it." };
    }
    claims = parsed as CartTokenClaims;
  } catch {
    return { ok: false, reason: "malformed", message: "This cart code is damaged. Ask the shopper to refresh it." };
  }

  const expected = Buffer.from(sign(secret, canonical(claims)));
  const actual = Buffer.from(mac);
  // Length check first: timingSafeEqual throws on unequal lengths.
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
    return { ok: false, reason: "bad_signature", message: "This cart code could not be verified." };
  }

  const now = opts.now ?? Math.floor(Date.now() / 1000);
  if (claims.expiresAt <= now) {
    return {
      ok: false,
      reason: "expired",
      message: "This cart code has expired. Ask the shopper to tap Refresh on their phone.",
    };
  }

  if (opts.expectedStoreId && claims.storeId !== opts.expectedStoreId) {
    return {
      ok: false,
      reason: "wrong_store",
      message: "This cart belongs to a different store.",
    };
  }

  return { ok: true, claims };
}

/**
 * Generic short-lived signed value — used for session cookies on the
 * staff surfaces. Same construction as above, separate secret.
 */
export function signValue(value: string, secret: string): string {
  assertSecret(secret);
  return `${value}.${sign(secret, value)}`;
}

export function unsignValue(signed: string, secret: string): string | null {
  assertSecret(secret);
  const dot = signed.lastIndexOf(".");
  if (dot <= 0) return null;
  const value = signed.slice(0, dot);
  const mac = Buffer.from(signed.slice(dot + 1));
  const expected = Buffer.from(sign(secret, value));
  if (mac.length !== expected.length || !timingSafeEqual(mac, expected)) return null;
  return value;
}
