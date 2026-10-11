/**
 * Role-based access control
 * =========================
 *
 * One table of capabilities, consulted by BOTH the server (to refuse) and the
 * UI (to hide). The server check is the security boundary; the UI check is
 * only so people are not shown buttons that would fail.
 *
 * Least privilege: a cashier can *propose* a product but not publish it; a
 * manager can hire cashiers but not other managers; only the owner sees
 * profit margin and can manage managers.
 */
import type { StaffRole } from "./types/index";

export type Capability =
  | "dashboard.view"
  | "dashboard.margin" // profit figures: owner only
  | "sales.view"
  | "inventory.view"
  | "inventory.adjust"
  | "products.view"
  | "products.request" // propose a new product (goes to approval queue)
  | "products.publish" // add directly / approve requests / edit / reprice
  | "promotions.manage"
  | "staff.view"
  | "staff.manage_floor" // create/disable cashiers and stock clerks
  | "staff.manage_managers" // create/disable managers
  | "shifts.view"
  | "audit.view";

const ALL: Capability[] = [
  "dashboard.view",
  "dashboard.margin",
  "sales.view",
  "inventory.view",
  "inventory.adjust",
  "products.view",
  "products.request",
  "products.publish",
  "promotions.manage",
  "staff.view",
  "staff.manage_floor",
  "staff.manage_managers",
  "shifts.view",
  "audit.view",
];

export const ROLE_CAPABILITIES: Readonly<Record<StaffRole, readonly Capability[]>> = Object.freeze({
  owner: ALL,
  admin: ALL,
  manager: [
    "dashboard.view",
    "sales.view",
    "inventory.view",
    "inventory.adjust",
    "products.view",
    "products.request",
    "products.publish",
    "promotions.manage",
    "staff.view",
    "staff.manage_floor",
    "shifts.view",
  ],
  cashier: ["products.view", "products.request"],
  stock_clerk: ["inventory.view", "products.view", "products.request"],
  auditor: ["dashboard.view", "dashboard.margin", "sales.view", "inventory.view", "products.view", "shifts.view", "audit.view", "staff.view"],
});

export function can(user: { roles: readonly StaffRole[] } | null | undefined, cap: Capability): boolean {
  if (!user) return false;
  return user.roles.some((r) => ROLE_CAPABILITIES[r]?.includes(cap));
}

/** Which roles a given user is allowed to assign when creating staff. */
export function assignableRoles(user: { roles: readonly StaffRole[] }): StaffRole[] {
  if (can(user, "staff.manage_managers")) return ["manager", "cashier", "stock_clerk", "auditor"];
  if (can(user, "staff.manage_floor")) return ["cashier", "stock_clerk"];
  return [];
}

export const ROLE_LABELS: Readonly<Record<StaffRole, string>> = Object.freeze({
  owner: "Owner",
  admin: "Admin",
  manager: "Manager",
  cashier: "Cashier",
  stock_clerk: "Stock clerk",
  auditor: "Auditor",
});
