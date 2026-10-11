import { z } from "zod";
import { adjustStock, parseBody, route } from "@aisle/db";
import { adminContext } from "@/lib/server";

export const POST = route(async (req) => {
  const { user, store } = await adminContext(req, "inventory.adjust");
  const b = await parseBody(req, z.object({ productId: z.string(), countedQuantity: z.number().min(0).max(100000), reason: z.string().min(3).max(200) }));
  return adjustStock({ storeId: store._id, productId: b.productId, countedQuantity: b.countedQuantity, reason: b.reason, performedBy: user._id });
});
