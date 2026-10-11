import { z } from "zod";
import { parseBody, rejectProductRequest, route } from "@aisle/db";
import { adminContext } from "@/lib/server";

export const POST = route(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const { user, store } = await adminContext(req, "products.publish");
  const { id } = await ctx.params;
  const { reason } = await parseBody(req, z.object({ reason: z.string().min(3).max(300) }));
  return { request: await rejectProductRequest(id, user, reason, store._id) };
});
