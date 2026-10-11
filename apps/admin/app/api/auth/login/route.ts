import { z } from "zod";
import { ADMIN_COOKIE, clientIp, cookieHeader, json, parseBody, route, sealCookie, staffLogin } from "@aisle/db";

const Body = z.object({ identifier: z.string().min(2).max(120), password: z.string().min(1).max(200) });

export const POST = route(async (req) => {
  const { identifier, password } = await parseBody(req, Body);
  const { session, user } = await staffLogin(identifier, password, { ip: clientIp(req), userAgent: req.headers.get("user-agent") ?? undefined });
  return json({ user }, { headers: { "Set-Cookie": cookieHeader(ADMIN_COOKIE, sealCookie(session._id), { maxAgeSeconds: 12 * 3600 }) } });
});
