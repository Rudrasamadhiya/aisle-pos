import { z } from "zod";
import { parseBody, recordWastage, route } from "@aisle/db";
import { adminContext } from "@/lib/server";

export const POST = route(async (req) => {
  const { user, store } = await adminContext(req, "inventory.adjust");
  const b = await parseBody(req, z.object({ batchId: z.string(), quantity: z.number().positive(), reason: z.enum(["expired", "damaged", "spoiled", "recalled"]) }));
  return recordWastage({ storeId: store._id, batchId: b.batchId, quantity: b.quantity, reason: b.reason, performedBy: user._id });
});
