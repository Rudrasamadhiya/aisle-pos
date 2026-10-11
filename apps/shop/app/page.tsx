import { headers } from "next/headers";
import { getDefaultStore, pingDb } from "@aisle/db";
import { networkInterfaces } from "node:os";

export const dynamic = "force-dynamic";

function lanAddresses() {
  return Object.values(networkInterfaces())
    .flat()
    .filter((n): n is NonNullable<typeof n> => Boolean(n && n.family === "IPv4" && !n.internal))
    .map((n) => n.address);
}

/** Status page: confirms the API is up and shows the address the phone app should use. */
export default async function Home() {
  const [db, store] = await Promise.all([pingDb(), getDefaultStore().catch(() => null)]);
  const host = (await headers()).get("host") ?? "";
  const ips = lanAddresses();
  return (
    <main className="mx-auto max-w-xl px-6 py-16">
      <p className="text-sm font-medium text-primary">Aisle</p>
      <h1 className="mt-1 font-display text-3xl font-semibold">Shopper API</h1>
      <p className="mt-2 text-ink-muted">This server powers the Aisle mobile app. Open the app with Expo Go on a phone on the same Wi-Fi.</p>
      <dl className="mt-8 space-y-3 rounded-xl border border-border bg-surface p-5 text-sm">
        <div className="flex justify-between"><dt className="text-ink-muted">Database</dt><dd>{db.ok ? `OK · replica set ${db.replicaSet} · ${db.latencyMs} ms` : `DOWN — ${db.error}`}</dd></div>
        <div className="flex justify-between"><dt className="text-ink-muted">Store</dt><dd>{store?.name ?? "not seeded"}</dd></div>
        <div className="flex justify-between"><dt className="text-ink-muted">This page</dt><dd className="font-mono">{host}</dd></div>
        <div className="flex justify-between gap-4"><dt className="text-ink-muted">Phone should use</dt><dd className="text-right font-mono">{ips.map((ip) => `http://${ip}:3000`).join(", ") || "—"}</dd></div>
      </dl>
    </main>
  );
}
