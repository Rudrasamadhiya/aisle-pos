import { z } from "zod";
import { paise } from "@aisle/core";
import { closeShift, parseBody, route } from "@aisle/db";
import { tillContext } from "@/lib/server";

const Body = z.object({ declaredCash: z.number().int().min(0), note: z.string().max(300).optional() });

export const POST = route(async (req) => {
  const { user, shift } = await tillContext(req, { needShift: true });
  const body = await parseBody(req, Body);
  return closeShift({ shiftId: shift!._id, closedBy: user._id, declaredCash: paise(body.declaredCash), note: body.note });
});
