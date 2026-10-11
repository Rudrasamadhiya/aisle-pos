import { bearerToken, openCookie, revokeSession, route } from "@aisle/db";

export const POST = route(async (req) => {
  const token = bearerToken(req);
  const id = token ? openCookie(token) : null;
  if (id) await revokeSession(id);
  return { ok: true };
});
