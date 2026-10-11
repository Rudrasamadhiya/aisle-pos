import { redirect } from "next/navigation";
import { can } from "@aisle/core";
import { pageContext } from "@/lib/server";
import { Counters } from "@/components/counters";

export const metadata = { title: "Counters & shifts" };

export default async function CountersPage() {
  const ctx = await pageContext();
  if (!ctx) redirect("/login");
  if (!can(ctx.user, "shifts.view")) redirect("/");
  return <Counters />;
}
