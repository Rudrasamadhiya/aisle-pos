import { redirect } from "next/navigation";
import { can } from "@aisle/core";
import { pageContext } from "@/lib/server";
import { homeFor } from "@/lib/nav";
import { Dashboard } from "@/components/dashboard";

export const metadata = { title: "Overview" };

export default async function OverviewPage() {
  const ctx = await pageContext();
  if (!ctx) redirect("/login");
  // Cashiers and clerks have no dashboard; send them to their own tools.
  if (!can(ctx.user, "dashboard.view")) redirect(homeFor((c) => can(ctx.user, c)));
  return <Dashboard firstName={ctx.user.name.split(" ")[0] ?? ctx.user.name} />;
}
