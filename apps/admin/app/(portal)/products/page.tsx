import { redirect } from "next/navigation";
import { can } from "@aisle/core";
import { pageContext } from "@/lib/server";
import { Catalogue } from "@/components/catalogue";

export const metadata = { title: "Catalogue" };

export default async function ProductsPage() {
  const ctx = await pageContext();
  if (!ctx) redirect("/login");
  if (!can(ctx.user, "products.view")) redirect("/");
  return <Catalogue canEdit={can(ctx.user, "products.publish")} canRequest={can(ctx.user, "products.request")} />;
}
