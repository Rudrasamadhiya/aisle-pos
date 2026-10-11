"use client";
import useSWR from "swr";
import { motion } from "framer-motion";
import { AlertTriangle, CheckCircle2, Clock3, MonitorSmartphone, QrCode, Receipt } from "lucide-react";
import { Badge, Card, EmptyState, Skeleton, cn, fadeUp, formatDate, formatTime, rupees, stagger } from "@aisle/ui";
import { swrFetcher } from "@/lib/api";
import { PageHeader } from "./shell";

interface ShiftToday {
  shiftId: string;
  registerCode: string;
  cashierName: string;
  status: string;
  openedAt: string;
  closedAt: string | null;
  salesCount: number;
  salesTotal: number;
  voidCount: number;
  expectedCash: number;
  declaredCash: number | null;
  variance: number | null;
  varianceFlag: string;
  qrBills: number;
  avgCheckoutSeconds: number;
  itemsScanned: number;
}
interface Register { _id: string; code: string; name: string; openShift: { cashierId: string; openedAt: string } | null }
interface HistoryRow { _id: string; registerCode: string; cashierName: string; openedAt: string; closedAt: string; salesCount: number; salesTotal: number; variance: number | null; varianceFlag: string; voidCount: number }

const FLAG = {
  ok: { tone: "success", label: "Balanced", icon: CheckCircle2 },
  review: { tone: "warning", label: "Small difference", icon: AlertTriangle },
  investigate: { tone: "danger", label: "Investigate", icon: AlertTriangle },
  pending: { tone: "neutral", label: "Not counted", icon: Clock3 },
} as const;

const signed = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${rupees(Math.abs(v))}`;

export function Counters() {
  const { data, isLoading } = useSWR<{ today: ShiftToday[]; registers: Register[]; history: HistoryRow[] }>("/api/counters", swrFetcher, { refreshInterval: 20_000 });

  const byTill = new Map<string, ShiftToday[]>();
  for (const s of data?.today ?? []) byTill.set(s.registerCode, [...(byTill.get(s.registerCode) ?? []), s]);

  return (
    <div>
      <PageHeader eyebrow="Operations" title="Counters & shifts" description="Who worked each till today, what they took, how fast the queue moved, and whether the cash drawer balanced at close." />

      {isLoading && <div className="grid gap-4 lg:grid-cols-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-72 rounded-xl" />)}</div>}

      <motion.div variants={stagger(0.06)} initial="hidden" animate="show" className="grid gap-4 lg:grid-cols-3">
        {data?.registers.map((r) => {
          const shifts = byTill.get(r.code) ?? [];
          const open = shifts.find((s) => s.status === "open");
          const total = shifts.reduce((s, x) => s + x.salesTotal, 0);
          return (
            <motion.div key={r._id} variants={fadeUp}>
              <Card className={cn("h-full p-5", open && "border-success/30")}>
                <div className="flex items-start justify-between">
                  <div>
                    <p className="flex items-center gap-2 font-mono text-xl font-semibold"><MonitorSmartphone className="h-5 w-5 text-ink-faint" aria-hidden /> {r.code}</p>
                    <p className="text-xs text-ink-faint">{r.name}</p>
                  </div>
                  {open ? <Badge tone="success" dot>Open · {open.cashierName.split(" ")[0]}</Badge> : <Badge>Closed</Badge>}
                </div>
                <p className="mt-4 font-display text-3xl font-semibold">{rupees(total, { whole: true })}</p>
                <p className="text-xs text-ink-faint">{shifts.reduce((s, x) => s + x.salesCount, 0)} bills today</p>

                <ol className="mt-4 space-y-3">
                  {shifts.length === 0 && <li className="text-sm text-ink-faint">No shift today</li>}
                  {shifts.map((s) => {
                    const f = FLAG[(s.varianceFlag as keyof typeof FLAG) ?? "pending"] ?? FLAG.pending;
                    return (
                      <li key={s.shiftId} className="rounded-lg border border-border bg-raised p-3">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium">{s.cashierName}</span>
                          <span className="font-mono text-xs text-ink-faint">{formatTime(s.openedAt)} – {s.closedAt ? formatTime(s.closedAt) : "now"}</span>
                        </div>
                        <dl className="mt-2 grid grid-cols-3 gap-2 text-xs">
                          <div><dt className="text-ink-faint">Bills</dt><dd className="flex items-center gap-1 font-mono"><Receipt className="h-3 w-3" aria-hidden />{s.salesCount}</dd></div>
                          <div><dt className="text-ink-faint">QR</dt><dd className="flex items-center gap-1 font-mono"><QrCode className="h-3 w-3" aria-hidden />{s.qrBills}</dd></div>
                          <div><dt className="text-ink-faint">Avg time</dt><dd className="flex items-center gap-1 font-mono"><Clock3 className="h-3 w-3" aria-hidden />{s.avgCheckoutSeconds || "—"}s</dd></div>
                        </dl>
                        <div className="mt-2 flex items-center justify-between border-t border-border/60 pt-2 text-xs">
                          <span className="font-mono text-ink">{rupees(s.salesTotal)}</span>
                          {s.status === "open" ? (
                            <span className="text-ink-faint">Drawer {rupees(s.expectedCash, { whole: true })} expected</span>
                          ) : (
                            <Badge tone={f.tone}><f.icon className="h-3 w-3" aria-hidden /> {s.variance !== null && s.variance !== 0 ? signed(s.variance) : f.label}</Badge>
                          )}
                        </div>
                        {s.voidCount > 0 && <p className="mt-1 text-[11px] text-warning">{s.voidCount} void{s.voidCount > 1 ? "s" : ""} this shift</p>}
                      </li>
                    );
                  })}
                </ol>
              </Card>
            </motion.div>
          );
        })}
      </motion.div>

      <h2 className="mb-3 mt-10 font-display text-lg font-semibold">Recent closed shifts</h2>
      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs uppercase tracking-wider text-ink-faint">
                <th className="px-5 py-3 font-medium">Date</th>
                <th className="px-3 py-3 font-medium">Till</th>
                <th className="px-3 py-3 font-medium">Cashier</th>
                <th className="px-3 py-3 text-right font-medium">Bills</th>
                <th className="px-3 py-3 text-right font-medium">Takings</th>
                <th className="px-5 py-3 text-right font-medium">Drawer</th>
              </tr>
            </thead>
            <tbody>
              {data?.history.length === 0 && <tr><td colSpan={6}><EmptyState title="No closed shifts yet" /></td></tr>}
              {data?.history.map((h) => {
                const f = FLAG[(h.varianceFlag as keyof typeof FLAG) ?? "pending"] ?? FLAG.pending;
                return (
                  <tr key={h._id} className="border-b border-border/60 last:border-0">
                    <td className="px-5 py-2.5 text-ink-muted">{formatDate(h.openedAt, { weekday: "short", day: "numeric", month: "short" })} <span className="font-mono text-xs text-ink-faint">{formatTime(h.openedAt)}–{formatTime(h.closedAt)}</span></td>
                    <td className="px-3 py-2.5 font-mono">{h.registerCode}</td>
                    <td className="px-3 py-2.5">{h.cashierName}</td>
                    <td className="px-3 py-2.5 text-right font-mono">{h.salesCount}</td>
                    <td className="px-3 py-2.5 text-right font-mono">{rupees(h.salesTotal, { whole: true })}</td>
                    <td className="px-5 py-2.5 text-right"><Badge tone={f.tone}><f.icon className="h-3 w-3" aria-hidden /> {h.variance ? signed(h.variance) : f.label}</Badge></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
