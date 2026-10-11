import "server-only";
import { cookies } from "next/headers";
import { ADMIN_COOKIE, DomainError, getStaffSession, getStoreById, openCookie, requireStaff } from "@aisle/db";
import { can, type Capability } from "@aisle/core";

/** Resolve the signed-in staff member for an API request, optionally enforcing a capability. */
export async function adminContext(req: Request, cap?: Capability) {
  const { user } = await requireStaff(req, undefined, ADMIN_COOKIE);
  if (cap && !can(user, cap)) throw new DomainError("forbidden", "Your role does not have access to this", 403);
  const storeId = user.storeIds[0];
  if (!storeId) throw new DomainError("no_store", "Your account is not assigned to a store", 403);
  const store = await getStoreById(storeId);
  return { user, store };
}

/** Same, for server components. */
export async function pageContext() {
  const jar = await cookies();
  const sessionId = openCookie(jar.get(ADMIN_COOKIE)?.value);
  if (!sessionId) return null;
  const found = await getStaffSession(sessionId).catch(() => null);
  if (!found) return null;
  const storeId = found.user.storeIds[0];
  if (!storeId) return null;
  const store = await getStoreById(storeId);
  return { user: found.user, store };
}
