"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import useSWR from "swr";
import { motion } from "framer-motion";
import { CircleDot, LogOut, MonitorSmartphone, Wallet } from "lucide-react";
import { Badge, Button, Field, Input, Logo, Skeleton, cn, fadeUp, stagger, rupees, timeAgo, toast } from "@aisle/ui";
import { api, ApiError, swrFetcher } from "@/lib/api";

interface RegisterRow {
  _id: string;
  code: string;
  name: string;
  openShift: { _id: string; cashierId: string; openedAt: string } | null;
}

const FLOATS = [100000, 200000, 300000, 500000];

export function OpenShift({ cashierName, storeName }: { cashierName: string; storeName: string }) {
  const router = useRouter();
  const { data, isLoading } = useSWR<{ registers: RegisterRow[] }>("/api/registers", swrFetcher, { refreshInterval: 10_000 });
  const [selected, setSelected] = useState<string | null>(null);
  const [float, setFloat] = useState("2000");
  const [busy, setBusy] = useState(false);

  const floatPaise = Math.round(Number(float.replace(/[^\d.]/g, "")) * 100);
  const valid = Number.isFinite(floatPaise) && floatPaise >= 0;

  async function open() {
    if (!selected || !valid) return;
    setBusy(true);
    try {
      await api("/api/shift/open", { body: { registerId: selected, openingFloat: floatPaise } });
      toast.success("Shift opened. Drawer float recorded.");
      router.refresh();
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "Could not open the shift");
      setBusy(false);
    }
  }

  async function logout() {
    await api("/api/auth/logout", { body: {} }).catch(() => undefined);
    router.replace("/login");
  }

  return (
    <main className="grain relative min-h-dvh overflow-hidden px-6 py-8">
      <div aria-hidden className="pointer-events-none absolute -right-40 top-20 h-[480px] w-[480px] rounded-full bg-primary/10 blur-[120px]" />
      <header className="relative z-raised mx-auto flex max-w-5xl items-center justify-between">
        <Logo label="Aisle Till" sub={storeName} />
        <Button variant="ghost" size="sm" onClick={logout}>
          <LogOut className="h-4 w-4" aria-hidden /> Sign out
        </Button>
      </header>

      <motion.section variants={stagger(0.06)} initial="hidden" animate="show" className="relative z-raised mx-auto mt-14 max-w-5xl">
        <motion.p variants={fadeUp} className="text-sm font-medium text-primary">
          Namaste, {cashierName.split(" ")[0]}
        </motion.p>
        <motion.h1 variants={fadeUp} className="mt-2 font-display text-4xl font-semibold tracking-tight">
          Which counter are you on?
        </motion.h1>
        <motion.p variants={fadeUp} className="mt-2 max-w-xl text-ink-muted">
          Pick your till and count the opening float. Every sale you ring up is reconciled against this drawer when you close.
        </motion.p>

        <motion.div variants={fadeUp} className="mt-10 grid gap-4 sm:grid-cols-3" role="radiogroup" aria-label="Till">
          {isLoading &&
            Array.from({ length: 3 }, (_, i) => <Skeleton key={i} className="h-40 rounded-xl" />)}
          {data?.registers.map((r) => {
            const busyTill = Boolean(r.openShift);
            const active = selected === r._id;
            return (
              <button
                key={r._id}
                type="button"
                role="radio"
                aria-checked={active}
                disabled={busyTill}
                onClick={() => setSelected(r._id)}
                className={cn(
                  "group relative overflow-hidden rounded-xl border p-5 text-left transition-all duration-base ease-out",
                  busyTill ? "cursor-not-allowed border-border bg-surface opacity-55" : "cursor-pointer border-border bg-surface hover:border-primary/50 hover:bg-raised",
                  active && "border-primary bg-primary/[0.06] shadow-glow",
                )}
              >
                <div className="flex items-start justify-between">
                  <MonitorSmartphone className={cn("h-6 w-6", active ? "text-primary" : "text-ink-faint")} aria-hidden />
                  {busyTill ? (
                    <Badge tone="warning" dot>
                      In use · {timeAgo(r.openShift!.openedAt)}
                    </Badge>
                  ) : (
                    <Badge tone="success" dot>
                      Free
                    </Badge>
                  )}
                </div>
                <p className="mt-6 font-mono text-2xl font-semibold tracking-tight">{r.code}</p>
                <p className="mt-1 text-sm text-ink-muted">{r.name}</p>
                {active && <CircleDot className="absolute bottom-4 right-4 h-5 w-5 text-primary" aria-hidden />}
              </button>
            );
          })}
        </motion.div>

        <motion.div variants={fadeUp} className="card mt-6 flex flex-col gap-5 p-5 sm:flex-row sm:items-end">
          <div className="flex-1">
            <Field label="Opening float (cash in drawer)" hint="Count the notes and coins before your first sale." error={valid ? null : "Enter an amount in rupees"}>
              {(id, d) => (
                <Input id={id} aria-describedby={d} inputMode="decimal" value={float} onChange={(e) => setFloat(e.target.value)} leading={<Wallet className="h-4 w-4" />} className="font-mono" />
              )}
            </Field>
            <div className="mt-3 flex flex-wrap gap-2">
              {FLOATS.map((f) => (
                <button key={f} type="button" onClick={() => setFloat(String(f / 100))} className="rounded-md border border-border px-2.5 py-1 font-mono text-xs text-ink-muted transition-colors hover:border-primary/50 hover:text-ink">
                  {rupees(f, { whole: true })}
                </button>
              ))}
            </div>
          </div>
          <Button size="xl" onClick={open} disabled={!selected || !valid} loading={busy} className="sm:w-64">
            Open {data?.registers.find((r) => r._id === selected)?.code ?? "till"}
          </Button>
        </motion.div>
      </motion.section>
    </main>
  );
}
