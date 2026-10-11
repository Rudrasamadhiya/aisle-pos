import { z } from "zod";
import { parseBody, route, updateStaff } from "@aisle/db";
import { adminContext } from "@/lib/server";

const Body = z.object({ isActive: z.boolean().optional(), password: z.string().min(8).max(100).optional(), pin: z.string().regex(/^\d{4,6}$/).nullable().optional(), unlock: z.boolean().optional() });

export const PATCH = route(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const { user, store } = await adminContext(req, "staff.view");
  const { id } = await ctx.params;
  return { staff: await updateStaff(user, store._id, id, await parseBody(req, Body)) };
});
