"use client";
import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import { AlertTriangle, CheckCircle2, Clock3, QrCode, Receipt, Wallet } from "lucide-react";
import { Badge, Button, Dialog, Money, cn, rupees } from "@aisle/ui";
import { api, ApiError } from "@/lib/api";
import type { MeResponse } from "@/lib/types";

/** Indian currency denominations in paise, for counting the drawer. */
const DENOMS = [200000, 50000, 20000, 10000, 5000, 2000, 1000, 500, 200, 100];

interface CloseReport {
  shift: { expectedCash: number; declaredCash: number; variance: number; salesCount: number; salesTotal: number };
  paymentBreakdown: Array<{ method: string; count: number; amount: number }>;
  denominationsHint: string;
}

export function ShiftDialog({ open, me, onClose, onClosed }: { open: boolean; me: MeResponse | undefined; onClose: () => void; onClosed: () => void }) {
  const [counts, setCounts] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<CloseReport | null>(null);
  const [step, setStep] = useState<"summary" | "count">("summary");

  useEffect(() => {
    if (open) {
      setCounts({});
      setError(null);
      setReport(null);
      setStep("summary");
    }
  }, [open]);

  const declared = DENOMS.reduce((s, d) => s + d * (Number(counts[d]) || 0), 0);
  const snap = me?.shift;

  async function close() {
    setBusy(true);
    setError(null);
    try {
      setReport(await api<CloseReport>("/api/shift/close", { body: { declaredCash: declared } }));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Could not close the shift");
    } finally {
      setBusy(false);
    }
  }

  if (report) {
    const v = report.shift.variance;
    return (
      <Dialog open={open} onOpenChange={() => onClosed()} title="Shift closed" description={report.denominationsHint} size="md" footer={<Button onClick={onClosed}>Done — sign out</Button>}>
        <div className="space-y-4">
          <div className={cn("flex items-center gap-4 rounded-xl border p-4", v === 0 ? "border-success/30 bg-success/10" : Math.abs(v) <= 1000 ? "border-warning/30 bg-warning/10" : "border-danger/30 bg-danger/10")}>
            {v === 0 ? <CheckCircle2 className="h-8 w-8 text-success" aria-hidden /> : <AlertTriangle className="h-8 w-8 text-warning" aria-hidden />}
            <div className="flex-1">
              <p className="text-sm text-ink-muted">Drawer variance</p>
              <p className="font-mono text-3xl font-semibold">{v > 0 ? "+" : v < 0 ? "−" : ""}{rupees(Math.abs(v))}</p>
            </div>
            <div className="text-right text-sm">
              <p className="text-ink-muted">Expected <Money paise={report.shift.expectedCash} className="font-mono text-ink" /></p>
              <p className="text-ink-muted">Counted <Money paise={report.shift.declaredCash} className="font-mono text-ink" /></p>
            </div>
          </div>
          <dl className="grid grid-cols-2 gap-3">
            {report.paymentBreakdown.map((p) => (
              <div key={p.method} className="rounded-lg border border-border p-3">
                <dt className="text-xs uppercase text-ink-faint">{p.method.replace("_", " ")} · {p.count}</dt>
                <dd className="font-mono text-lg font-semibold"><Money paise={p.amount} /></dd>
              </div>
            ))}
          </dl>
        </div>
      </Dialog>
    );
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => !v && onClose()}
      title={step === "summary" ? "Your shift" : "Count the drawer"}
      description={step === "summary" ? `${me?.register?.code ?? ""} · ${me?.user.name ?? ""}` : "Enter how many of each note and coin are in the drawer."}
      size="lg"
      footer={
        step === "summary" ? (
          <>
            <Button variant="ghost" onClick={onClose}>Back to billing</Button>
            <Button variant="secondary" onClick={() => setStep("count")}>Close shift…</Button>
          </>
        ) : (
          <>
            <Button variant="ghost" onClick={() => setStep("summary")}>Back</Button>
            <Button onClick={close} loading={busy}>Close with {rupees(declared)}</Button>
          </>
        )
      }
    >
      {step === "summary" && snap && (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
          <Tile icon={<Receipt className="h-4 w-4" />} label="Bills" value={String(snap.shift.salesCount)} />
          <Tile icon={<Wallet className="h-4 w-4" />} label="Takings" value={rupees(snap.shift.salesTotal)} />
          <Tile icon={<Wallet className="h-4 w-4" />} label="Cash expected in drawer" value={rupees(snap.shift.expectedCash)} />
          <Tile icon={<Receipt className="h-4 w-4" />} label="Average bill" value={rupees(snap.averageBill)} />
          <Tile icon={<QrCode className="h-4 w-4" />} label="Express (QR) bills" value={`${snap.qrBills}`} />
          <Tile icon={<Clock3 className="h-4 w-4" />} label="Avg checkout time" value={snap.averageCheckoutSeconds ? `${snap.averageCheckoutSeconds}s` : "—"} />
        </div>
      )}
      {step === "count" && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-x-6 gap-y-2 sm:grid-cols-2">
            {DENOMS.map((d) => (
              <label key={d} className="flex items-center gap-3">
                <span className={cn("w-16 rounded-md px-2 py-1 text-center font-mono text-sm font-semibold", d >= 1000 ? "bg-primary/12 text-primary" : "bg-raised text-ink-muted")}>{rupees(d, { whole: true })}</span>
                <span className="text-ink-faint">×</span>
                <input
                  inputMode="numeric"
                  value={counts[d] ?? ""}
                  onChange={(e) => setCounts((c) => ({ ...c, [d]: e.target.value.replace(/\D/g, "").slice(0, 5) }))}
                  className="h-10 w-20 rounded-md border border-border bg-surface px-2 text-right font-mono outline-none focus:border-ring"
                  aria-label={`Number of ${rupees(d, { whole: true })}`}
                />
                <span className="ml-auto font-mono text-sm text-ink-muted">{rupees(d * (Number(counts[d]) || 0), { whole: true })}</span>
              </label>
            ))}
          </div>
          <motion.div layout className="flex items-center justify-between rounded-xl border border-border bg-sunken p-4">
            <span className="text-sm text-ink-muted">Counted total</span>
            <span className="font-mono text-3xl font-semibold">{rupees(declared)}</span>
          </motion.div>
          {snap && (
            <p className="text-xs text-ink-faint">
              The system expects <span className="font-mono">{rupees(snap.shift.expectedCash)}</span>. The difference is recorded as the variance — count honestly, it is what the audit looks at.
            </p>
          )}
          {error && <p role="alert" className="rounded-md bg-danger/10 p-2 text-sm text-danger">{error}</p>}
        </div>
      )}
    </Dialog>
  );
}

function Tile({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return (
    <div className="rounded-lg border border-border bg-raised p-3">
      <p className="flex items-center gap-1.5 text-xs text-ink-faint">{icon} {label}</p>
      <p className="mt-1 font-mono text-xl font-semibold">{value}</p>
    </div>
  );
}

export { Badge };
