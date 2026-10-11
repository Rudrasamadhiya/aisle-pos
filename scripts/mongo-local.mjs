#!/usr/bin/env node
/**
 * Run MongoDB locally WITHOUT Docker.
 *
 *   npm run db:local
 *
 * Starts `.mongo/bin/mongod.exe` as a single-node REPLICA SET (rs0) on
 * 127.0.0.1:27017, data in `.mongo/data`. A replica set — not a standalone
 * server — is required for multi-document transactions (checkout) and change
 * streams (live price/stock updates). On first run the set is initiated
 * automatically. Leave this terminal open; Ctrl+C shuts MongoDB down cleanly.
 */
import { spawn } from "node:child_process";
import { createWriteStream, existsSync, mkdirSync } from "node:fs";
import { createConnection } from "node:net";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { MongoClient } from "mongodb";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const bin = resolve(root, ".mongo/bin", process.platform === "win32" ? "mongod.exe" : "mongod");
const dataDir = resolve(root, ".mongo/data");
const logFile = resolve(root, ".mongo/mongod.log");
const PORT = 27017;

if (!existsSync(bin)) {
  console.error(
    `\nMongoDB server not found at ${bin}\n\n` +
      "Download MongoDB 8.0 Community (Windows x64 ZIP) from https://www.mongodb.com/try/download/community\n" +
      "and copy bin/mongod.exe into .mongo/bin/  — or use Docker instead: npm run db:up\n",
  );
  process.exit(1);
}

const portBusy = () =>
  new Promise((ok) => {
    const s = createConnection({ host: "127.0.0.1", port: PORT });
    s.once("connect", () => (s.destroy(), ok(true)));
    s.once("error", () => ok(false));
  });

if (await portBusy()) {
  console.log(`Something is already listening on ${PORT} — assuming MongoDB is running. Checking replica set...`);
  await ensureReplicaSet();
  process.exit(0);
}

mkdirSync(dataDir, { recursive: true });
const log = createWriteStream(logFile, { flags: "a" });
const mongod = spawn(bin, ["--replSet", "rs0", "--port", String(PORT), "--bind_ip", "127.0.0.1", "--dbpath", dataDir, "--wiredTigerCacheSizeGB", "1"], {
  stdio: ["ignore", "pipe", "pipe"],
  windowsHide: true,
});
mongod.stdout.pipe(log);
mongod.stderr.pipe(log);

let stopping = false;
mongod.on("exit", (code) => {
  if (!stopping) console.error(`\nmongod exited unexpectedly (code ${code}). See ${logFile}`);
  process.exit(code ?? 1);
});
const stop = () => {
  if (stopping) return;
  stopping = true;
  console.log("\nStopping MongoDB...");
  mongod.kill();
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);

// Wait for the port, then make sure the replica set is initiated and primary.
for (let i = 0; i < 60 && !(await portBusy()); i += 1) await new Promise((r) => setTimeout(r, 500));
await ensureReplicaSet();
console.log(`\n\x1b[32mMongoDB 8 is running\x1b[0m as replica set rs0 on 127.0.0.1:${PORT}`);
console.log(`\x1b[2mData: ${dataDir}\nLog:  ${logFile}\nLeave this window open. Ctrl+C to stop.\x1b[0m\n`);

async function ensureReplicaSet() {
  const client = new MongoClient(`mongodb://127.0.0.1:${PORT}/?directConnection=true`, { serverSelectionTimeoutMS: 5000 });
  try {
    await client.connect();
    const admin = client.db("admin");
    try {
      await admin.command({ replSetGetStatus: 1 });
    } catch (e) {
      // 94 = NotYetInitialized: first run on this data directory.
      if (e?.code !== 94) throw e;
      await admin.command({ replSetInitiate: { _id: "rs0", members: [{ _id: 0, host: `127.0.0.1:${PORT}` }] } });
      console.log("Initiated replica set rs0");
    }
    for (let i = 0; i < 40; i += 1) {
      const hello = await admin.command({ hello: 1 });
      if (hello.isWritablePrimary) return;
      await new Promise((r) => setTimeout(r, 500));
    }
    throw new Error("Replica set did not elect a primary within 20 s");
  } finally {
    await client.close();
  }
}
