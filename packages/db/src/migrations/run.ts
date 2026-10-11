/**
 * Schema migration runner
 *
 *   npm run db:migrate            # idempotent: apply validators, indexes, views
 *   npm run db:migrate -- --fresh # DROP the database first (dev only)
 *
 * Idempotent by design: it converges the live database to the declared
 * schema whatever state it is in, so it is safe to run on every deploy.
 *   - missing collection  -> createCollection with validator
 *   - existing collection -> collMod to the current validator
 *   - index changed       -> dropped and rebuilt
 *   - views               -> always dropped and recreated (they hold no data)
 */
import { createHash } from "node:crypto";
import { MongoServerError, type Db } from "mongodb";
import { getDb, closeClient, MONGODB_DB } from "../client";
import { validators } from "../collections/validators";
import { indexes } from "../indexes/index";
import { views } from "../pipelines/views";

const SCHEMA_VERSION = 1;
const fresh = process.argv.includes("--fresh");

const c = {
  dim: (s: string) => `\x1b[2m${s}\x1b[0m`,
  green: (s: string) => `\x1b[32m${s}\x1b[0m`,
  yellow: (s: string) => `\x1b[33m${s}\x1b[0m`,
  red: (s: string) => `\x1b[31m${s}\x1b[0m`,
  bold: (s: string) => `\x1b[1m${s}\x1b[0m`,
};

async function ensureCollection(db: Db, name: string, validator: Record<string, unknown>) {
  const existing = await db.listCollections({ name }, { nameOnly: true }).toArray();
  if (existing.length === 0) {
    await db.createCollection(name, { validator, validationLevel: "strict", validationAction: "error" });
    return "created";
  }
  await db.command({ collMod: name, validator, validationLevel: "strict", validationAction: "error" });
  return "updated";
}

async function ensureIndexes(db: Db, collection: string) {
  const specs = indexes[collection] ?? [];
  if (specs.length === 0) return { created: 0, rebuilt: 0 };
  const coll = db.collection(collection);
  let created = 0;
  let rebuilt = 0;
  for (const spec of specs) {
    const { serves: _serves, ...desc } = spec;
    try {
      await coll.createIndexes([desc]);
      created += 1;
    } catch (e) {
      // Same name, different definition: the declared schema wins.
      if (e instanceof MongoServerError && (e.codeName === "IndexOptionsConflict" || e.codeName === "IndexKeySpecsConflict")) {
        await coll.dropIndex(desc.name!);
        await coll.createIndexes([desc]);
        rebuilt += 1;
      } else {
        throw e;
      }
    }
  }
  return { created, rebuilt };
}

async function main() {
  const db = await getDb();
  const started = Date.now();

  const hello = await db.admin().command({ hello: 1 });
  if (!hello.setName) {
    console.error(
      c.red("\nMongoDB is running as a standalone server, not a replica set.\n") +
        "Checkout needs multi-document transactions, which require a replica set.\n" +
        "Use the bundled Docker setup:  npm run db:up\n",
    );
    process.exit(1);
  }

  console.log(c.bold(`\nAisle schema migration`) + c.dim(` -> ${MONGODB_DB} @ replica set ${hello.setName}\n`));

  if (fresh) {
    if (process.env.NODE_ENV === "production") {
      console.error(c.red("Refusing --fresh in production."));
      process.exit(1);
    }
    await db.dropDatabase();
    console.log(c.yellow("  dropped database (--fresh)\n"));
  }

  // 1. Collections + validators
  console.log(c.bold("Collections & validators"));
  for (const [name, validator] of Object.entries(validators)) {
    const result = await ensureCollection(db, name, validator);
    console.log(`  ${result === "created" ? c.green("+") : c.dim("~")} ${name.padEnd(22)} ${c.dim(result)}`);
  }

  // 2. Indexes
  console.log(c.bold("\nIndexes"));
  let totalIdx = 0;
  for (const name of Object.keys(indexes)) {
    const { created, rebuilt } = await ensureIndexes(db, name);
    totalIdx += created + rebuilt;
    console.log(`  ${c.green("✓")} ${name.padEnd(22)} ${c.dim(`${created + rebuilt} index(es)${rebuilt ? `, ${rebuilt} rebuilt` : ""}`)}`);
  }

  // 3. Views (always recreated; they hold no data)
  console.log(c.bold("\nViews"));
  for (const v of views) {
    const exists = await db.listCollections({ name: v.name }, { nameOnly: true }).toArray();
    if (exists.length) await db.collection(v.name).drop();
    await db.createCollection(v.name, { viewOn: v.viewOn, pipeline: v.pipeline });
    console.log(`  ${c.green("✓")} ${v.name.padEnd(22)} ${c.dim(`on ${v.viewOn}`)}`);
  }

  // 4. Record what was applied
  const checksum = createHash("sha256")
    .update(JSON.stringify({ validators, indexes, views }))
    .digest("hex")
    .slice(0, 16);
  await db.collection<{ _id: string }>("_migrations").updateOne(
    { _id: `schema_v${SCHEMA_VERSION}` },
    { $set: { appliedAt: new Date(), checksum, collections: Object.keys(validators).length, indexes: totalIdx, views: views.length } },
    { upsert: true },
  );

  console.log(
    c.green(`\nDone in ${Date.now() - started} ms`) +
      c.dim(` — ${Object.keys(validators).length} collections, ${totalIdx} indexes, ${views.length} views, checksum ${checksum}\n`),
  );
}

main()
  .catch((e) => {
    console.error(c.red("\nMigration failed:"), e instanceof Error ? e.message : e);
    if (e instanceof Error && /ECONNREFUSED|Server selection timed out/.test(e.message)) {
      console.error(c.yellow("Is MongoDB running? Start Docker Desktop, then: npm run db:up"));
    }
    process.exitCode = 1;
  })
  .finally(() => closeClient());
