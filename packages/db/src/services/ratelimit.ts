/**
 * Fixed-window rate limiter backed by MongoDB.
 *
 * One atomic upsert per check: `$inc` the counter for the current window and
 * read it back. A TTL index on `expiresAt` deletes stale windows, so the
 * collection never grows. Using the database (rather than process memory)
 * means the limit holds across every app instance — an attacker cannot dodge
 * an OTP limit by hitting a different server.
 */
import { col } from "../client";

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

export async function rateLimit(key: string, limit: number, windowSeconds: number): Promise<RateLimitResult> {
  const now = Date.now();
  const windowStart = Math.floor(now / (windowSeconds * 1000)) * windowSeconds * 1000;
  const expiresAt = new Date(windowStart + windowSeconds * 1000);
  const buckets = await col<{ _id: string; count: number; expiresAt: Date }>("rate_limits");
  const doc = await buckets.findOneAndUpdate(
    { _id: `${key}:${windowStart}` },
    { $inc: { count: 1 }, $setOnInsert: { expiresAt } },
    { upsert: true, returnDocument: "after" },
  );
  const count = doc?.count ?? 1;
  return {
    allowed: count <= limit,
    remaining: Math.max(0, limit - count),
    retryAfterSeconds: Math.max(1, Math.ceil((expiresAt.getTime() - now) / 1000)),
  };
}
