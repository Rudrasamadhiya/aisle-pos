import { z } from "zod";
import { paise } from "@aisle/core";
import { parseBody, recordCashMovement, route, verifySupervisor } from "@aisle/db";
import { tillContext } from "@/lib/server";

const Body = z.object({
  direction: z.enum(["in", "out"]),
  amount: z.number().int().positive(),
  reason: z.string().min(3).max(120),
  approval: z.object({ employeeCode: z.string(), pin: z.string() }),
});

/** Float top-up or petty-cash payout. Always supervisor-approved. */
export const POST = route(async (req) => {
  const { user, store, shift } = await tillContext(req, { needShift: true });
  const body = await parseBody(req, Body);
  const sup = await verifySupervisor(store._id, body.approval.employeeCode, body.approval.pin);
  return { shift: await recordCashMovement({ shiftId: shift!._id, cashierId: user._id, direction: body.direction, amount: paise(body.amount), reason: body.reason, approvedBy: sup._id }) };
});
