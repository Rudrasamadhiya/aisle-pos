import "server-only";
import { cookies } from "next/headers";
import {
  STAFF_COOKIE,
  getOpenShiftForCashier,
  getStaffSession,
  getStoreById,
  openCookie,
  requireStaff,
  DomainError,
} from "@aisle/db";
import type { StaffRole } from "@aisle/core";

/** Roles allowed to operate a till. */
export const TILL_ROLES: StaffRole[] = ["cashier", "manager", "admin", "owner"];

/** Resolve user + store (+ open shift) for an API request. */
export async function tillContext(req: Request, opts: { needShift?: boolean } = {}) {
  const { user } = await requireStaff(req, TILL_ROLES);
  const storeId = user.storeIds[0];
  if (!storeId) throw new DomainError("no_store", "Your account is not assigned to a store", 403);
  const store = await getStoreById(storeId);
  const shift = await getOpenShiftForCashier(store._id, user._id);
  if (opts.needShift && !shift) throw new DomainError("shift_not_open", "Open a shift on a till first", 409);
  return { user, store, shift };
}

/** Same, for server components (reads the cookie via next/headers). */
export async function pageContext() {
  const jar = await cookies();
  const sessionId = openCookie(jar.get(STAFF_COOKIE)?.value);
  if (!sessionId) return null;
  const found = await getStaffSession(sessionId).catch(() => null);
  if (!found || !found.user.roles.some((r) => TILL_ROLES.includes(r))) return null;
  const storeId = found.user.storeIds[0];
  if (!storeId) return null;
  const store = await getStoreById(storeId);
  const shift = await getOpenShiftForCashier(store._id, found.user._id);
  return { user: found.user, store, shift };
}
