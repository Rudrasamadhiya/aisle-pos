import { STAFF_COOKIE, cookieHeader, json, openCookie, readCookie, revokeSession, route } from "@aisle/db";

export const POST = route(async (req) => {
  const id = openCookie(readCookie(req, STAFF_COOKIE));
  if (id) await revokeSession(id);
  return json({ ok: true }, { headers: { "Set-Cookie": cookieHeader(STAFF_COOKIE, "", { clear: true }) } });
});
