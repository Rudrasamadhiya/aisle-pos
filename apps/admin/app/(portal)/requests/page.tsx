import { redirect } from "next/navigation";
import { can } from "@aisle/core";
import { pageContext } from "@/lib/server";
import { RequestsQueue } from "@/components/requests-queue";

export const metadata = { title: "Verify new products" };

export default async function RequestsPage() {
  const ctx = await pageContext();
  if (!ctx) redirect("/login");
  if (!can(ctx.user, "products.request")) redirect("/");
  return <RequestsQueue canReview={can(ctx.user, "products.publish")} />;
}
