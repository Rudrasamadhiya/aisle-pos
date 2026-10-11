import { z } from "zod";
import { paise } from "@aisle/core";
import { openShift, parseBody, route } from "@aisle/db";
import { tillContext } from "@/lib/server";

const Body = z.object({ registerId: z.string().min(1), openingFloat: z.number().int().min(0).max(10_000_000) });

export const POST = route(async (req) => {
  const { user, store } = await tillContext(req);
  const body = await parseBody(req, Body);
  const shift = await openShift({ storeId: store._id, registerId: body.registerId, cashierId: user._id, openingFloat: paise(body.openingFloat) });
  return { shift };
});
