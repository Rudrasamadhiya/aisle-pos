#!/usr/bin/env node
/** Wait (up to 60 s) until MongoDB answers and is a writable replica-set primary. */
import { MongoClient } from "mongodb";

const uri = process.env.MONGODB_URI ?? "mongodb://127.0.0.1:27017/?directConnection=true";
for (let i = 0; i < 60; i += 1) {
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 1000 });
  try {
    await client.connect();
    const hello = await client.db("admin").command({ hello: 1 });
    if (hello.isWritablePrimary && hello.setName) {
      console.log(`MongoDB ready (replica set ${hello.setName})`);
      process.exit(0);
    }
  } catch {
    /* not up yet */
  } finally {
    await client.close().catch(() => {});
  }
  await new Promise((r) => setTimeout(r, 1000));
}
console.error("MongoDB did not become ready within 60 s");
process.exit(1);
