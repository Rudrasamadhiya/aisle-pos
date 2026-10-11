import { redirect } from "next/navigation";
import { can } from "@aisle/core";
import { pageContext } from "@/lib/server";
import { Inventory } from "@/components/inventory";

export const metadata = { title: "Stock & expiry" };

export default async function InventoryPage() {
  const ctx = await pageContext();
  if (!ctx) redirect("/login");
  if (!can(ctx.user, "inventory.view")) redirect("/");
  return <Inventory canAdjust={can(ctx.user, "inventory.adjust")} />;
}
