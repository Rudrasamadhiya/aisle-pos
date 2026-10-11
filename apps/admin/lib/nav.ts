import type { Capability } from "@aisle/core/client";

export interface NavItem {
  href: string;
  label: string;
  icon: "dashboard" | "products" | "add" | "requests" | "inventory" | "offers" | "staff" | "counters";
  cap: Capability;
  /** Shown to people who can request but not publish (cashiers, clerks). */
  altLabel?: string;
}

/** Navigation is filtered by capability, so each role sees only its own tools. */
export const NAV: NavItem[] = [
  { href: "/", label: "Overview", icon: "dashboard", cap: "dashboard.view" },
  { href: "/counters", label: "Counters & shifts", icon: "counters", cap: "shifts.view" },
  { href: "/products", label: "Catalogue", icon: "products", cap: "products.view" },
  { href: "/products/new", label: "Add product", icon: "add", cap: "products.request" },
  { href: "/requests", label: "Verify new products", icon: "requests", cap: "products.request", altLabel: "My requests" },
  { href: "/inventory", label: "Stock & expiry", icon: "inventory", cap: "inventory.view" },
  { href: "/offers", label: "Offers", icon: "offers", cap: "promotions.manage" },
  { href: "/staff", label: "Staff", icon: "staff", cap: "staff.view" },
];

/** Where each role lands after signing in. */
export function homeFor(caps: (c: Capability) => boolean): string {
  if (caps("dashboard.view")) return "/";
  if (caps("inventory.view")) return "/inventory";
  return "/products/new";
}
