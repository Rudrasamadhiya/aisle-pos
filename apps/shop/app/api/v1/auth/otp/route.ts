import { z } from "zod";
import { clientIp, parseBody, requestOtp, route } from "@aisle/db";

export const POST = route(async (req) => {
  const { phone } = await parseBody(req, z.object({ phone: z.string().min(10).max(16) }));
  return requestOtp(phone, clientIp(req));
});
