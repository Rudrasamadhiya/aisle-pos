import { z } from "zod";
import { STAFF_COOKIE, clientIp, cookieHeader, json, parseBody, route, sealCookie, staffLogin } from "@aisle/db";
import { TILL_ROLES } from "@/lib/server";

const Body = z.object({ identifier: z.string().min(2).max(120), password: z.string().min(1).max(200) });

export const POST = route(async (req) => {
  const { identifier, password } = await parseBody(req, Body);
  const { session, user } = await staffLogin(identifier, password, {
    ip: clientIp(req),
    userAgent: req.headers.get("user-agent") ?? undefined,
    requiredRoles: TILL_ROLES,
  });
  return json(
    { user },
    { headers: { "Set-Cookie": cookieHeader(STAFF_COOKIE, sealCookie(session._id), { maxAgeSeconds: 12 * 3600 }) } },
  );
});
