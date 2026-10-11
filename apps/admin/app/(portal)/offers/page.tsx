import { redirect } from "next/navigation";
import { can } from "@aisle/core";
import { pageContext } from "@/lib/server";
import { OffersManager } from "@/components/offers-manager";

export const metadata = { title: "Offers" };

export default async function OffersPage() {
  const ctx = await pageContext();
  if (!ctx) redirect("/login");
  if (!can(ctx.user, "promotions.manage")) redirect("/");
  return <OffersManager />;
}
