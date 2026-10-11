import { z } from "zod";
import { approveProductRequest, parseBody, route } from "@aisle/db";
import { adminContext } from "@/lib/server";
import { ProductFormBase } from "@/lib/schemas";

export const POST = route(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const { user, store } = await adminContext(req, "products.publish");
  const { id } = await ctx.params;
  const body = await parseBody(req, ProductFormBase.omit({ gtin: true }).extend({ reviewNote: z.string().max(300).optional() }));
  return approveProductRequest(id, user, body, store._id);
});
