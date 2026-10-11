import { z } from "zod";
import { can } from "@aisle/core";
import { listProductRequests, parseBody, route, submitProductRequest } from "@aisle/db";
import { adminContext } from "@/lib/server";
import { DraftSchema } from "@/lib/schemas";

/** Managers see the whole queue; requesters see their own submissions. */
export const GET = route(async (req) => {
  const { user, store } = await adminContext(req, "products.request");
  const status = (new URL(req.url).searchParams.get("status") ?? undefined) as "pending" | "approved" | "rejected" | undefined;
  const mine = !can(user, "products.publish");
  return { requests: await listProductRequests(store._id, { status, ...(mine ? { submittedBy: user._id } : {}) }), canReview: !mine };
});

const Body = z.object({
  gtin: z.string().min(8).max(14),
  draft: DraftSchema,
  source: z.enum(["open_food_facts", "manual"]),
  confidence: z.number().nullable().optional(),
  fieldsFromSource: z.array(z.string()).optional(),
  note: z.string().max(300).optional(),
});

export const POST = route(async (req) => {
  const { user, store } = await adminContext(req, "products.request");
  const b = await parseBody(req, Body);
  return { request: await submitProductRequest({ storeId: store._id, actor: user, gtin: b.gtin, draft: b.draft, source: b.source, confidence: b.confidence ?? null, fieldsFromSource: b.fieldsFromSource, note: b.note }) };
});
