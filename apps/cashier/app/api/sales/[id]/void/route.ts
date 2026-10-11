import { z } from "zod";
import { parseBody, route, voidSale } from "@aisle/db";
import { tillContext } from "@/lib/server";

const Body = z.object({ reason: z.string().min(4).max(200), approval: z.object({ employeeCode: z.string(), pin: z.string() }) });

export const POST = route(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const { user, store } = await tillContext(req);
  const { id } = await ctx.params;
  const body = await parseBody(req, Body);
  return { sale: await voidSale({ saleId: id, storeId: store._id, requestedBy: user._id, reason: body.reason, approval: body.approval }) };
});
