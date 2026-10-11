import { redirect } from "next/navigation";
import { pageContext } from "@/lib/server";
import { Shell } from "@/components/shell";

export const dynamic = "force-dynamic";

export default async function PortalLayout({ children }: { children: React.ReactNode }) {
  const ctx = await pageContext().catch(() => null);
  if (!ctx) redirect("/login");
  return (
    <Shell user={{ _id: ctx.user._id, name: ctx.user.name, employeeCode: ctx.user.employeeCode, roles: ctx.user.roles }} storeName={ctx.store.name}>
      {children}
    </Shell>
  );
}
