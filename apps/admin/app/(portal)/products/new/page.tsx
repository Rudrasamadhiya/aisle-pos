import { redirect } from "next/navigation";
import { can } from "@aisle/core";
import { pageContext } from "@/lib/server";
import { AddProduct } from "@/components/add-product";

export const metadata = { title: "Add product" };

export default async function AddProductPage() {
  const ctx = await pageContext();
  if (!ctx) redirect("/login");
  if (!can(ctx.user, "products.request")) redirect("/");
  return <AddProduct canPublish={can(ctx.user, "products.publish")} />;
}
