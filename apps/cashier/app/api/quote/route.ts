import { z } from "zod";
import { parseBody, quoteSale, route } from "@aisle/db";
import { tillContext } from "@/lib/server";
import { Line } from "@/lib/schemas";

const Body = z.object({
  lines: z.array(Line).max(500),
  customerId: z.string().nullable().optional(),
  billDiscount: z.number().int().min(0).optional(),
  bagCount: z.number().int().min(0).max(20).optional(),
});

export const POST = route(async (req) => {
  const { store } = await tillContext(req);
  const body = await parseBody(req, Body);
  if (body.lines.length === 0) return { quote: null };
  return { quote: await quoteSale({ storeId: store._id, ...body }) };
});
