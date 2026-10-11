/**
 * MongoDB connection and transaction handling.
 *
 * One `MongoClient` per process. The driver keeps a connection pool inside
 * it, so creating a client per request (a very common Next.js mistake)
 * exhausts the server's connection limit within minutes under load.
 *
 * In `next dev`, modules are re-evaluated on every hot reload; caching the
 * client on `globalThis` stops each reload from leaking a whole new pool.
 */
import { config as loadDotenv } from "dotenv";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import {
  MongoClient,
  type ClientSession,
  type Db,
  type Collection,
  type Document,
  type TransactionOptions,
  ReadConcern,
  WriteConcern,
  ReadPreference,
} from "mongodb";
import { COLLECTIONS } from "@aisle/core/types";

/**
 * Load the single root `.env` regardless of which workspace is running.
 * Walks up from cwd so `apps/admin` and `packages/db` both find it.
 */
function loadRootEnv() {
  let dir = process.cwd();
  for (let i = 0; i < 5; i += 1) {
    const candidate = resolve(dir, ".env");
    if (existsSync(candidate)) {
      loadDotenv({ path: candidate });
      return;
    }
    dir = resolve(dir, "..");
  }
}
loadRootEnv();

const MONGODB_URI = process.env.MONGODB_URI ?? "mongodb://127.0.0.1:27017/?directConnection=true";
const MONGODB_DB = process.env.MONGODB_DB ?? "aisle";

type GlobalWithMongo = typeof globalThis & {
  __aisleMongo?: { client: MongoClient; ready: Promise<MongoClient> };
};
const g = globalThis as GlobalWithMongo;

function createClient(): { client: MongoClient; ready: Promise<MongoClient> } {
  const client = new MongoClient(MONGODB_URI, {
    appName: "aisle-pos",
    maxPoolSize: 30,
    minPoolSize: 2,
    // Fail fast when the DB is down, so the UI shows "offline" instead of
    // hanging a till for 30 s (the driver default).
    serverSelectionTimeoutMS: 5_000,
    connectTimeoutMS: 5_000,
    retryWrites: true,
    retryReads: true,
    // Majority write concern: an acknowledged sale survives a primary failover.
    writeConcern: { w: "majority" },
  });
  return { client, ready: client.connect() };
}

export function getClient(): Promise<MongoClient> {
  if (!g.__aisleMongo) g.__aisleMongo = createClient();
  return g.__aisleMongo.ready.catch((err) => {
    // Do not cache a failed connection — let the next request retry.
    g.__aisleMongo = undefined;
    throw err;
  });
}

export async function getDb(): Promise<Db> {
  return (await getClient()).db(MONGODB_DB);
}

type CollKey = keyof typeof COLLECTIONS;

/** Typed collection accessor: `await col<Sale>("sales")`. */
/** Every document in this schema has a string ULID `_id`, not an ObjectId. */
export type AnyDoc = Document & { _id: string };

export async function col<T extends Document = AnyDoc>(name: CollKey | string): Promise<Collection<T>> {
  const db = await getDb();
  const resolved = (COLLECTIONS as Record<string, string>)[name] ?? name;
  return db.collection<T>(resolved);
}

/**
 * Transaction settings for money-moving operations.
 *
 * - `snapshot` read concern: every read inside the transaction sees one
 *   consistent point in time, so stock checked at the start of checkout is
 *   the same stock decremented at the end.
 * - `majority` write concern: commit only once a majority of the replica set
 *   has the write. A sale never "un-happens" after the receipt prints.
 * - `primary` read preference: required for transactions.
 */
export const MONEY_TXN: TransactionOptions = {
  readConcern: new ReadConcern("snapshot"),
  writeConcern: new WriteConcern("majority"),
  readPreference: ReadPreference.primary,
  maxCommitTimeMS: 10_000,
};

/**
 * Run `fn` inside a multi-document ACID transaction.
 *
 * `session.withTransaction` retries the whole callback on
 * `TransientTransactionError` (a write conflict with another till) and
 * retries the commit on `UnknownTransactionCommitResult`. So `fn` MUST be
 * idempotent with respect to anything outside the database — no sending SMS
 * or calling a payment gateway inside it. Do those after it returns.
 */
export async function withTransaction<T>(
  fn: (session: ClientSession) => Promise<T>,
  options: TransactionOptions = MONEY_TXN,
): Promise<T> {
  const client = await getClient();
  const session = client.startSession();
  try {
    let result: T | undefined;
    await session.withTransaction(async (s) => {
      result = await fn(s);
    }, options);
    return result as T;
  } finally {
    await session.endSession();
  }
}

/**
 * Gapless per-key sequence (bill numbers, GRN numbers).
 *
 * `findOneAndUpdate` with `$inc` + `upsert` is atomic on a single document.
 * Called inside the caller's transaction, the number is only consumed if the
 * bill commits — an aborted checkout does not burn a bill number, which keeps
 * the invoice series gapless as GST rules require.
 */
export async function nextSequence(key: string, session?: ClientSession): Promise<number> {
  const counters = await col<{ _id: string; value: number; updatedAt: Date }>("counters");
  const doc = await counters.findOneAndUpdate(
    { _id: key },
    { $inc: { value: 1 }, $set: { updatedAt: new Date() } },
    { upsert: true, returnDocument: "after", ...(session ? { session } : {}) },
  );
  if (!doc) throw new Error(`Sequence ${key} could not be allocated`);
  return doc.value;
}

/** Lightweight health probe for /api/health and the "offline" banner. */
export async function pingDb(): Promise<{ ok: boolean; latencyMs: number; replicaSet?: string; error?: string }> {
  const started = performance.now();
  try {
    const db = await getDb();
    const hello = await db.admin().command({ hello: 1 });
    return { ok: true, latencyMs: Math.round(performance.now() - started), replicaSet: hello.setName };
  } catch (e) {
    return { ok: false, latencyMs: Math.round(performance.now() - started), error: e instanceof Error ? e.message : String(e) };
  }
}

export async function closeClient(): Promise<void> {
  if (g.__aisleMongo) {
    const { client } = g.__aisleMongo;
    g.__aisleMongo = undefined;
    await client.close();
  }
}

export { MONGODB_DB };
