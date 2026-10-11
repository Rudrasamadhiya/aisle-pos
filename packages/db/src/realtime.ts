/**
 * Real-time updates via MongoDB change streams
 * ============================================
 *
 * A change stream is the database telling us "this document just changed",
 * pushed over the existing connection — the oplog, exposed as an API. It is
 * the reason the shopper sees a price drop and the admin sees a sale the
 * instant they commit, with no polling.
 *
 * Fan-out: ONE change stream per collection per server process, multiplexed
 * to any number of browser connections through an in-process EventEmitter.
 * Opening a change stream per browser tab would cost a server-side cursor
 * each and collapse under a few hundred shoppers.
 *
 * Durability: every event carries a resume token. If the stream drops
 * (network blip, primary election), we reopen it `startAfter` the last token
 * and miss nothing — the oplog replays the gap.
 *
 * Change streams require a replica set, which is why Docker runs one.
 */
import { EventEmitter } from "node:events";
import type { ChangeStream, ResumeToken } from "mongodb";
import { col, getDb } from "./client";

export type RealtimeEvent =
  | { type: "price"; storeId: string | null; productId: string; sellingPrice: number; mrp: number; reason: string; at: string }
  | { type: "stock"; storeId: string; productId: string; onHand: number; available: number; state: "in_stock" | "low" | "out_of_stock"; at: string }
  | { type: "sale"; storeId: string; saleId: string; billNumber: string; grandTotal: number; status: string; itemCount: number; qr: boolean; registerId: string; at: string }
  | { type: "cart"; storeId: string; cartId: string; status: string; saleId: string | null; at: string };

type Listener = (e: RealtimeEvent) => void;

class RealtimeHub {
  private emitter = new EventEmitter();
  private streams: ChangeStream[] = [];
  private started: Promise<void> | null = null;
  private tokens = new Map<string, ResumeToken>();
  private stopped = false;
  status: "idle" | "live" | "unavailable" = "idle";

  constructor() {
    // Many SSE clients legitimately subscribe; the default cap of 10 is for leaks.
    this.emitter.setMaxListeners(0);
  }

  subscribe(listener: Listener): () => void {
    void this.ensureStarted();
    this.emitter.on("event", listener);
    return () => this.emitter.off("event", listener);
  }

  private ensureStarted(): Promise<void> {
    this.started ??= this.start().catch((e) => {
      this.status = "unavailable";
      this.started = null;
      console.warn("[realtime] change streams unavailable:", e instanceof Error ? e.message : e);
    });
    return this.started;
  }

  private async start() {
    const db = await getDb();
    const hello = await db.admin().command({ hello: 1 });
    if (!hello.setName) throw new Error("MongoDB is not a replica set; real-time updates are disabled");
    await Promise.all([this.watchPrices(), this.watchInventory(), this.watchSales(), this.watchCarts()]);
    this.status = "live";
  }

  private emit(e: RealtimeEvent) {
    this.emitter.emit("event", e);
  }

  /** Open a stream, and transparently reopen it from its resume token on error. */
  private async watch(name: string, open: (resumeAfter?: ResumeToken) => Promise<ChangeStream>, onChange: (change: Record<string, unknown>) => void) {
    const run = async (attempt: number) => {
      if (this.stopped) return;
      try {
        const stream = await open(this.tokens.get(name));
        this.streams.push(stream);
        stream.on("change", (change) => {
          this.tokens.set(name, change._id as ResumeToken);
          try {
            onChange(change as unknown as Record<string, unknown>);
          } catch (err) {
            console.error(`[realtime] ${name} handler failed`, err);
          }
        });
        stream.on("error", (err) => {
          console.warn(`[realtime] ${name} stream error, resuming:`, err.message);
          void stream.close().catch(() => undefined);
          setTimeout(() => void run(attempt + 1), Math.min(30_000, 500 * 2 ** attempt));
        });
      } catch (err) {
        setTimeout(() => void run(attempt + 1), Math.min(30_000, 500 * 2 ** attempt));
        if (attempt === 0) throw err;
      }
    };
    await run(0);
  }

  private watchPrices() {
    return this.watch(
      "prices",
      async (resume) => (await col("productPrices")).watch([{ $match: { operationType: "insert" } }], resume ? { startAfter: resume } : {}),
      (c) => {
        const d = c.fullDocument as { storeId: string | null; productId: string; sellingPrice: number; mrp: number; reason: string; effectiveFrom: Date };
        if (d.effectiveFrom > new Date()) return; // scheduled for later
        this.emit({ type: "price", storeId: d.storeId, productId: d.productId, sellingPrice: d.sellingPrice, mrp: d.mrp, reason: d.reason, at: new Date().toISOString() });
      },
    );
  }

  private watchInventory() {
    return this.watch(
      "inventory",
      async (resume) =>
        (await col("inventory")).watch(
          [{ $match: { operationType: { $in: ["update", "insert", "replace"] } } }],
          // `updateLookup` attaches the post-image so we know the new onHand
          // without a second query per event.
          { fullDocument: "updateLookup", ...(resume ? { startAfter: resume } : {}) },
        ),
      (c) => {
        const d = c.fullDocument as { storeId: string; productId: string; onHand: number; reserved: number; reorderLevel: number; safetyStock: number } | undefined;
        if (!d) return;
        const available = Math.max(0, d.onHand - d.reserved);
        const state = available <= 0 ? "out_of_stock" : available <= Math.max(d.reorderLevel, d.safetyStock) ? "low" : "in_stock";
        this.emit({ type: "stock", storeId: d.storeId, productId: d.productId, onHand: d.onHand, available, state, at: new Date().toISOString() });
      },
    );
  }

  private watchSales() {
    return this.watch(
      "sales",
      async (resume) =>
        (await col("sales")).watch(
          [
            { $match: { operationType: { $in: ["insert", "update"] } } },
            // Server-side projection: only these fields cross the wire, never
            // the whole bill with its line items and payment details.
            { $project: { operationType: 1, "fullDocument._id": 1, "fullDocument.storeId": 1, "fullDocument.billNumber": 1, "fullDocument.grandTotal": 1, "fullDocument.status": 1, "fullDocument.qrHandoff": 1, "fullDocument.registerId": 1, "fullDocument.items.lineNo": 1 } },
          ],
          { fullDocument: "updateLookup", ...(resume ? { startAfter: resume } : {}) },
        ),
      (c) => {
        const d = c.fullDocument as { _id: string; storeId: string; billNumber: string; grandTotal: number; status: string; qrHandoff?: unknown; registerId: string; items?: unknown[] } | undefined;
        if (!d) return;
        this.emit({ type: "sale", storeId: d.storeId, saleId: d._id, billNumber: d.billNumber, grandTotal: d.grandTotal, status: d.status, itemCount: d.items?.length ?? 0, qr: Boolean(d.qrHandoff), registerId: d.registerId, at: new Date().toISOString() });
      },
    );
  }

  private watchCarts() {
    return this.watch(
      "carts",
      async (resume) =>
        (await col("carts")).watch(
          [{ $match: { operationType: "update", "updateDescription.updatedFields.status": { $exists: true } } }],
          { fullDocument: "updateLookup", ...(resume ? { startAfter: resume } : {}) },
        ),
      (c) => {
        const d = c.fullDocument as { _id: string; storeId: string; status: string; saleId?: string | null } | undefined;
        if (!d) return;
        this.emit({ type: "cart", storeId: d.storeId, cartId: d._id, status: d.status, saleId: d.saleId ?? null, at: new Date().toISOString() });
      },
    );
  }

  async stop() {
    this.stopped = true;
    await Promise.all(this.streams.map((s) => s.close().catch(() => undefined)));
  }
}

const g = globalThis as typeof globalThis & { __aisleRealtime?: RealtimeHub };
export const realtime: RealtimeHub = (g.__aisleRealtime ??= new RealtimeHub());

/**
 * Build a Server-Sent Events `Response` for a Next.js route handler.
 *
 * SSE rather than WebSockets: the traffic is one-way (server -> browser),
 * SSE runs over plain HTTP so it passes proxies untouched, and the browser's
 * EventSource reconnects automatically.
 */
/**
 * Serverless hosts (Netlify, Vercel, Lambda) kill a function after a few
 * seconds, so there a stream is ended cleanly before that limit and the
 * browser reconnects 1 s later — "long polling" with the same API.
 * SSE_MAX_SECONDS overrides the detection; 0 means "never end".
 */
function streamLimitMs(): number | null {
  const explicit = process.env.SSE_MAX_SECONDS;
  if (explicit !== undefined && explicit !== "") return Number(explicit) > 0 ? Number(explicit) * 1000 : null;
  const serverless = Boolean(process.env.NETLIFY || process.env.AWS_LAMBDA_FUNCTION_NAME || process.env.VERCEL);
  return serverless ? 8_000 : null;
}

export function sseResponse(filter: (e: RealtimeEvent) => boolean, signal: AbortSignal): Response {
  const encoder = new TextEncoder();
  let unsubscribe: (() => void) | null = null;
  let heartbeat: ReturnType<typeof setInterval> | null = null;
  let deadline: ReturnType<typeof setTimeout> | null = null;
  const limit = streamLimitMs();

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (event: string, data: unknown) => {
        try {
          controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        } catch {
          cleanup();
        }
      };
      const cleanup = () => {
        unsubscribe?.();
        unsubscribe = null;
        if (heartbeat) clearInterval(heartbeat);
        heartbeat = null;
        if (deadline) clearTimeout(deadline);
        deadline = null;
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      };

      controller.enqueue(encoder.encode(`retry: ${limit ? 1000 : 3000}\n\n`));
      if (limit) deadline = setTimeout(cleanup, limit);
      send("hello", { status: realtime.status, at: new Date().toISOString() });
      unsubscribe = realtime.subscribe((e) => {
        if (filter(e)) send(e.type, e);
      });
      // Comment lines keep idle connections alive through proxies that kill
      // anything silent for 60 s.
      heartbeat = setInterval(() => {
        try {
          controller.enqueue(encoder.encode(`: ping\n\n`));
        } catch {
          cleanup();
        }
      }, 20_000);
      signal.addEventListener("abort", cleanup);
    },
    cancel() {
      unsubscribe?.();
      if (heartbeat) clearInterval(heartbeat);
      if (deadline) clearTimeout(deadline);
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
