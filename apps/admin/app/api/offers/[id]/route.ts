import { z } from "zod";
import { endPromotionNow, parseBody, route, setPromotionActive } from "@aisle/db";
import { adminContext } from "@/lib/server";

export const PATCH = route(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const { user, store } = await adminContext(req, "promotions.manage");
  const { id } = await ctx.params;
  const b = await parseBody(req, z.object({ isActive: z.boolean().optional(), endNow: z.boolean().optional() }));
  if (b.endNow) return { offer: await endPromotionNow(user, store._id, id) };
  return { offer: await setPromotionActive(user, store._id, id, Boolean(b.isActive)) };
});
