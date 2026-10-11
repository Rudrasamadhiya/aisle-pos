import { redirect } from "next/navigation";
import { pageContext } from "@/lib/server";
import { OpenShift } from "@/components/open-shift";
import { Terminal } from "@/components/terminal";

export const dynamic = "force-dynamic";

/** One route, two states: no open shift -> pick a till; open shift -> the terminal. */
export default async function Home() {
  const ctx = await pageContext().catch(() => null);
  if (!ctx) redirect("/login");
  if (!ctx.shift) return <OpenShift cashierName={ctx.user.name} storeName={ctx.store.name} />;
  return <Terminal />;
}
