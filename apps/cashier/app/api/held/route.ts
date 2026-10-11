import { z } from "zod";
import { paise } from "@aisle/core";
import { holdBill, listHeldBills, parseBody, route } from "@aisle/db";
import { tillContext } from "@/lib/server";
import { Line } from "@/lib/schemas";

const Body = z.object({
  label: z.string().min(1).max(60),
  customerId: z.string().nullable().optional(),
  cartId: z.string().nullable().optional(),
  cartTokenId: z.string().nullable().optional(),
  lines: z.array(Line).min(1).max(500),
  estimatedTotal: z.number().int().min(0),
});

export const GET = route(async (req) => {
  const { store } = await tillContext(req);
  return { held: await listHeldBills(store._id) };
});

export const POST = route(async (req) => {
  const { user, store, shift } = await tillContext(req, { needShift: true });
  const b = await parseBody(req, Body);
  const held = await holdBill({
    storeId: store._id,
    registerId: shift!.registerId,
    cashierId: user._id,
    label: b.label,
    customerId: b.customerId ?? null,
    cartId: b.cartId ?? null,
    cartTokenId: b.cartTokenId ?? null,
    lines: b.lines,
    itemCount: b.lines.length,
    estimatedTotal: paise(b.estimatedTotal),
  });
  return { held };
});
