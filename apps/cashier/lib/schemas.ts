import { z } from "zod";

/** One bill line as the till sends it. Prices are NOT accepted from the client. */
export const Line = z.object({
  productId: z.string().min(1),
  quantity: z.number().positive().max(999),
  capturedVia: z.enum(["qr_handoff", "scan", "manual", "lookup"]),
  lineDiscount: z.number().int().min(0).optional(),
  discountReason: z.string().max(120).optional(),
});
