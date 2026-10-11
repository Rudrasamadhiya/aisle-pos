import { z } from "zod";
import { completeSale, parseBody, route } from "@aisle/db";
import { tillContext } from "@/lib/server";
import { Line } from "@/lib/schemas";

const Body = z.object({
  clientRequestId: z.string().min(8).max(64),
  lines: z.array(Line).min(1).max(500),
  customerId: z.string().nullable().optional(),
  cartId: z.string().nullable().optional(),
  cartTokenId: z.string().nullable().optional(),
  billDiscount: z.number().int().min(0).optional(),
  billDiscountReason: z.string().max(120).optional(),
  bagCount: z.number().int().min(0).max(20).optional(),
  tenders: z
    .array(
      z.object({
        method: z.enum(["cash", "upi", "card", "wallet", "store_credit"]),
        amount: z.number().int().positive(),
        tendered: z.number().int().positive().optional(),
        reference: z.string().max(64).optional(),
        cardLast4: z.string().regex(/^\d{4}$/).optional(),
        upiVpa: z.string().max(80).optional(),
      }),
    )
    .max(6),
  loyaltyPointsToRedeem: z.number().int().min(0).optional(),
  approval: z.object({ employeeCode: z.string(), pin: z.string() }).nullable().optional(),
  startedAt: z.string().nullable().optional(),
});

export const POST = route(async (req) => {
  const { user, store, shift } = await tillContext(req, { needShift: true });
  const body = await parseBody(req, Body);
  const { sale, replayed } = await completeSale({
    ...body,
    storeId: store._id,
    registerId: shift!.registerId,
    shiftId: shift!._id,
    cashierId: user._id,
  });
  return { sale, replayed };
});
