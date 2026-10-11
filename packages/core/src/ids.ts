/**
 * Identifiers
 * ===========
 *
 * Two kinds of id, for two different jobs:
 *
 * 1. **ULID** — the internal `_id` on every document.
 *    26 characters, Crockford base32, `<48-bit timestamp><80-bit randomness>`.
 *    Chosen over `ObjectId` because it is URL-safe and readable in logs and
 *    receipts, and over UUIDv4 because v4 is pure entropy: inserting random
 *    keys into a B-tree scatters writes across the whole index and destroys
 *    cache locality. ULIDs sort by creation time, so inserts stay at the right
 *    edge of the index — which on a write-heavy `sales` or `stock_ledger`
 *    collection is the difference between a tight working set and thrashing.
 *    It also means `_id` sorts chronologically for free, so "latest 50 bills"
 *    needs no secondary index.
 *
 * 2. **Human document numbers** — `BLR-01/2526/000123`.
 *    What a customer reads back over the phone and what an auditor traces.
 *    These must be gapless and per-store sequential, which rules out random
 *    generation: they come from an atomic counter inside the same transaction
 *    as the document they label.
 */

import { randomBytes, randomInt } from "node:crypto";

const ENCODING = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"; // Crockford: no I, L, O, U
const ENCODING_LEN = 32;
const TIME_LEN = 10;
const RANDOM_LEN = 16;

/** Monotonic guard: ULIDs minted in the same millisecond must still ascend. */
let lastTime = -1;
let lastRandom: number[] = [];

function encodeTime(now: number): string {
  let time = now;
  let out = "";
  for (let i = TIME_LEN - 1; i >= 0; i -= 1) {
    out = ENCODING[time % ENCODING_LEN] + out;
    time = Math.floor(time / ENCODING_LEN);
  }
  return out;
}

function randomChars(): number[] {
  const bytes = randomBytes(RANDOM_LEN);
  const out: number[] = [];
  for (let i = 0; i < RANDOM_LEN; i += 1) {
    // Modulo bias across 32 values from a 256-value byte is exact (256 = 8*32),
    // so there is no bias to correct here.
    out.push(bytes[i]! % ENCODING_LEN);
  }
  return out;
}

/**
 * Increment the random component as a base-32 big integer. Used when two
 * ULIDs land in the same millisecond, so the second is still strictly greater
 * than the first and sort order never ties.
 */
function incrementRandom(chars: number[]): number[] {
  const out = [...chars];
  for (let i = out.length - 1; i >= 0; i -= 1) {
    if (out[i]! < ENCODING_LEN - 1) {
      out[i] = out[i]! + 1;
      return out;
    }
    out[i] = 0;
  }
  // Astronomically unlikely (2^80 collisions in one ms); reseed rather than wrap.
  return randomChars();
}

export function ulid(seedTime?: number): string {
  const now = seedTime ?? Date.now();
  if (now === lastTime) {
    lastRandom = incrementRandom(lastRandom);
  } else {
    lastTime = now;
    lastRandom = randomChars();
  }
  const randomPart = lastRandom.map((c) => ENCODING[c]).join("");
  return encodeTime(now) + randomPart;
}

const ULID_RE = /^[0-9A-HJKMNP-TV-Z]{26}$/;
export const isUlid = (value: string): boolean => ULID_RE.test(value);

/** Recover the creation timestamp from a ULID — handy in admin tooling. */
export function ulidTimestamp(id: string): Date | null {
  if (!isUlid(id)) return null;
  let time = 0;
  for (let i = 0; i < TIME_LEN; i += 1) {
    const idx = ENCODING.indexOf(id[i]!);
    if (idx < 0) return null;
    time = time * ENCODING_LEN + idx;
  }
  return new Date(time);
}

/**
 * Indian financial year label for a date: 1 April to 31 March.
 * `2025-07-15` -> `"2526"`. Invoice series must restart each financial year,
 * so this is part of the bill number rather than a calendar year.
 */
export function financialYearCode(date: Date): string {
  const year = date.getFullYear();
  const month = date.getMonth(); // 0-indexed; March is 2
  const startYear = month >= 3 ? year : year - 1;
  const endYear = startYear + 1;
  return `${String(startYear).slice(-2)}${String(endYear).slice(-2)}`;
}

/**
 * Format a document number. The sequence itself must come from an atomic
 * `findOneAndUpdate({$inc})` on a counters document inside the caller's
 * transaction — see `@aisle/db` `nextSequence()`. Generating it here would
 * race under concurrent tills.
 */
export function formatDocumentNumber(
  storeCode: string,
  sequence: number,
  date: Date = new Date(),
  width = 6,
): string {
  return `${storeCode}/${financialYearCode(date)}/${String(sequence).padStart(width, "0")}`;
}

/** Prefixed variants, so a number's type is obvious at a glance in a log. */
export const formatBillNumber = (storeCode: string, seq: number, date?: Date): string =>
  formatDocumentNumber(storeCode, seq, date);

export const formatReturnNumber = (storeCode: string, seq: number, date?: Date): string =>
  `RT/${formatDocumentNumber(storeCode, seq, date)}`;

export const formatGrnNumber = (storeCode: string, seq: number, date?: Date): string =>
  `GRN/${formatDocumentNumber(storeCode, seq, date)}`;

export const formatPoNumber = (storeCode: string, seq: number, date?: Date): string =>
  `PO/${formatDocumentNumber(storeCode, seq, date)}`;

export const formatCountNumber = (storeCode: string, seq: number, date?: Date): string =>
  `SC/${formatDocumentNumber(storeCode, seq, date)}`;

/**
 * Internal SKU: `AIS-<CATEGORY>-<SEQUENCE>`, e.g. `AIS-DRY-000142`.
 * Readable, typeable by a cashier, and sortable within a category.
 */
export function formatSku(categoryAbbrev: string, sequence: number): string {
  const abbrev = categoryAbbrev.toUpperCase().replace(/[^A-Z]/g, "").slice(0, 4) || "GEN";
  return `AIS-${abbrev}-${String(sequence).padStart(6, "0")}`;
}

/**
 * Opaque device id for guest shoppers. Lets a cart survive a page refresh
 * without requiring a login, and carries no personal data.
 */
export const newDeviceId = (): string => `dev_${randomBytes(16).toString("base64url")}`;

/** Numeric OTP for phone login. `randomInt` is CSPRNG-backed; `Math.random` is not. */
export function newOtp(digits = 6): string {
  const max = 10 ** digits;
  return String(randomInt(0, max)).padStart(digits, "0");
}

/** URL-safe random token for sessions and one-time links. */
export const newOpaqueToken = (bytes = 32): string => randomBytes(bytes).toString("base64url");
