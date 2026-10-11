import { z } from "zod";
import { assignableRoles } from "@aisle/core";
import { createStaff, listStaff, parseBody, route } from "@aisle/db";
import { adminContext } from "@/lib/server";

export const GET = route(async (req) => {
  const { user, store } = await adminContext(req, "staff.view");
  return { staff: await listStaff(store._id), assignable: assignableRoles(user), meId: user._id };
});

const Body = z.object({
  name: z.string().min(2).max(120),
  email: z.string().email(),
  phone: z.string().max(20).optional(),
  role: z.enum(["manager", "cashier", "stock_clerk", "auditor"]),
  password: z.string().min(8).max(100),
  pin: z.string().regex(/^\d{4,6}$/).optional(),
});

export const POST = route(async (req) => {
  const { user, store } = await adminContext(req, "staff.view");
  return createStaff(user, store._id, await parseBody(req, Body));
});
