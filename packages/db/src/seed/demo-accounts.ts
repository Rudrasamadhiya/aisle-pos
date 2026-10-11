/** Demo credentials for development seed data. Also listed in README.md. */
export const DEMO_STAFF = [
  { code: "EMP-1001", name: "Vikram Malhotra", email: "owner@aisle.store", password: "AisleOwner#2026", pin: "1357", roles: ["owner", "admin"] },
  { code: "EMP-1002", name: "Meera Iyer", email: "manager@aisle.store", password: "AisleManager#2026", pin: "2468", roles: ["manager"] },
  { code: "EMP-2001", name: "Priya Sharma", email: "priya@aisle.store", password: "AisleTill#2026", pin: null, roles: ["cashier"] },
  { code: "EMP-2002", name: "Arjun Nair", email: "arjun@aisle.store", password: "AisleTill#2026", pin: null, roles: ["cashier"] },
  { code: "EMP-2003", name: "Kavya Reddy", email: "kavya@aisle.store", password: "AisleTill#2026", pin: null, roles: ["cashier"] },
  { code: "EMP-3001", name: "Imran Khan", email: "stock@aisle.store", password: "AisleStock#2026", pin: null, roles: ["stock_clerk"] },
] as const;

export const DEMO_SHOPPER_PHONE = "+919876543210";
