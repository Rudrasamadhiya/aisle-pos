import { z } from "zod";
import { parseBody, redeemCartToken, route } from "@aisle/db";
import { tillContext } from "@/lib/server";

const Body = z.object({ token: z.string().min(20).max(1000) });

/** Shopper's phone QR scanned at the till: pull the whole cart onto the bill. */
export const POST = route(async (req) => {
  const { user, store, shift } = await tillContext(req, { needShift: true });
  const { token } = await parseBody(req, Body);
  return redeemCartToken(token, { storeId: store._id, registerId: shift!.registerId, cashierId: user._id });
});
