import { redirect } from "next/navigation";
import { can } from "@aisle/core";
import { pageContext } from "@/lib/server";
import { StaffManager } from "@/components/staff-manager";

export const metadata = { title: "Staff" };

export default async function StaffPage() {
  const ctx = await pageContext();
  if (!ctx) redirect("/login");
  if (!can(ctx.user, "staff.view")) redirect("/");
  return <StaffManager />;
}
