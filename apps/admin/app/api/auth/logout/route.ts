import { ADMIN_COOKIE, cookieHeader, json, openCookie, readCookie, revokeSession, route } from "@aisle/db";

export const POST = route(async (req) => {
  const id = openCookie(readCookie(req, ADMIN_COOKIE));
  if (id) await revokeSession(id);
  return json({ ok: true }, { headers: { "Set-Cookie": cookieHeader(ADMIN_COOKIE, "", { clear: true }) } });
});
