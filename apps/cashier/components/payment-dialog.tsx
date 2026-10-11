"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { QRCodeSVG } from "qrcode.react";
import { Banknote, Check, CreditCard, Crown, Smartphone, Trash2 } from "lucide-react";
import { Button, Dialog, Input, Kbd, Money, Switch, cn, rupees } from "@aisle/ui";
import { buildUpiIntent, paise } from "@aisle/core/client";
import type { QuoteResult } from "@/lib/types";

export interface Tender {
  method: "cash" | "upi" | "card";
  amount: number;
  tendered?: number;
  reference?: string;
  cardLast4?: string;
}

type Method = Tender["method"];
const METHODS: Array<{ id: Method; label: string; icon: typeof Banknote; key: string }> = [
  { id: "cash", label: "Cash", icon: Banknote, key: "1" },
  { id: "upi", label: "UPI", icon: Smartphone, key: "2" },
  { id: "card", label: "Card", icon: CreditCard, key: "3" },
];

/** Notes a customer is likely to hand over for this amount. */
function cashSuggestions(due: number): number[] {
  const r = due / 100;
  const out = new Set<number>([due]);
  for (const step of [10, 50, 100, 500]) out.add(Math.ceil(r / step) * step * 100);
  for (const note of [200, 500, 2000]) if (note * 100 > due) out.add(note * 100);
  return [...out].filter((v) => v >= due).sort((a, b) => a - b).slice(0, 5);
}

export function PaymentDialog({
  open,
  total,
  loyalty,
  upi,
  reference,
  busy,
  onClose,
  onComplete,
}: {
  open: boolean;
  total: number;
  loyalty: QuoteResult["loyalty"];
  upi: { vpa: string; name: string };
  reference: string;
  busy: boolean;
  onClose: () => void;
  onComplete: (tenders: Tender[], pointsToRedeem: number) => void;
}) {
  const [method, setMethod] = useState<Method>("cash");
  const [tenders, setTenders] = useState<Tender[]>([]);
  const [cash, setCash] = useState("");
  const [utr, setUtr] = useState("");
  const [last4, setLast4] = useState("");
  const [usePoints, setUsePoints] = useState(false);
  const cashRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setMethod("cash");
      setTenders([]);
      setCash("");
      setUtr("");
      setLast4("");
      setUsePoints(false);
    }
  }, [open]);

  const pointsValue = usePoints && loyalty ? loyalty.maxValue : 0;
  const pointsToRedeem = usePoints && loyalty ? loyalty.maxPoints : 0;
  const due = total - pointsValue;
  const paid = tenders.reduce((s, t) => s + t.amount, 0);
  const remaining = Math.max(0, due - paid);
  const cashPaise = Math.round((Number(cash.replace(/[^\d.]/g, "")) || 0) * 100);
  const change = Math.max(0, cashPaise - remaining);
  const suggestions = useMemo(() => cashSuggestions(remaining), [remaining]);

  // The moment the bill is covered, complete it — no extra confirm click.
  const submitted = useRef(false);
  useEffect(() => {
    if (!open) submitted.current = false;
    if (open && due > 0 && remaining === 0 && tenders.length > 0 && !submitted.current) {
      submitted.current = true;
      onComplete(tenders, pointsToRedeem);
    }
  }, [open, remaining, tenders, due, onComplete, pointsToRedeem]);

  useEffect(() => {
    if (open && method === "cash") setTimeout(() => cashRef.current?.focus(), 60);
  }, [open, method]);

  function addTender(t: Tender) {
    if (t.amount <= 0) return;
    setTenders((ts) => [...ts, t]);
    setCash("");
    setUtr("");
    setLast4("");
  }

  function takeCash(handed = cashPaise) {
    if (handed <= 0) return;
    // Handed over more than owed: the rest is change, and the tender is the remaining amount.
    addTender({ method: "cash", amount: Math.min(handed, remaining), tendered: handed });
  }

  const upiLink = buildUpiIntent({ payeeVpa: upi.vpa, payeeName: upi.name, amount: paise(remaining), transactionRef: reference });

  return (
    <Dialog open={open} onOpenChange={(v) => !v && !busy && onClose()} title="Take payment" description={`Bill total ${rupees(total)}`} size="xl" hideClose={busy}>
      <div
        className="grid gap-6 md:grid-cols-[1fr_300px]"
        onKeyDown={(e) => {
          const m = METHODS.find((x) => x.key === e.key && !(e.target instanceof HTMLInputElement));
          if (m) setMethod(m.id);
        }}
      >
        <div>
          <div className="grid grid-cols-3 gap-2" role="tablist" aria-label="Payment method">
            {METHODS.map((m) => (
              <button
                key={m.id}
                type="button"
                role="tab"
                aria-selected={method === m.id}
                onClick={() => setMethod(m.id)}
                className={cn(
                  "flex h-16 cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border text-sm font-medium transition-all duration-fast",
                  method === m.id ? "border-primary bg-primary/10 text-primary shadow-glow" : "border-border bg-raised text-ink-muted hover:text-ink",
                )}
              >
                <m.icon className="h-5 w-5" aria-hidden />
                <span className="flex items-center gap-1.5">{m.label} <Kbd className="h-4 text-[10px]">{m.key}</Kbd></span>
              </button>
            ))}
          </div>

          <div className="mt-5 min-h-[260px]">
            <AnimatePresence mode="wait">
              {method === "cash" && (
                <motion.div key="cash" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="space-y-4">
                  <label htmlFor="cash-in" className="text-sm font-medium text-ink-muted">Cash handed over</label>
                  <form onSubmit={(e) => { e.preventDefault(); takeCash(cashPaise || remaining); }}>
                    <Input ref={cashRef} id="cash-in" inputMode="decimal" value={cash} onChange={(e) => setCash(e.target.value)} placeholder={(remaining / 100).toFixed(2)} leading={<span className="font-mono text-lg">₹</span>} className="h-16 font-mono text-3xl" />
                  </form>
                  <div className="flex flex-wrap gap-2">
                    {suggestions.map((s, i) => (
                      <button key={s} type="button" onClick={() => takeCash(s)} className="h-11 cursor-pointer rounded-lg border border-border bg-raised px-4 font-mono text-sm font-medium transition-colors hover:border-primary/50 hover:text-primary">
                        {i === 0 ? `Exact ${rupees(s)}` : rupees(s, { whole: true })}
                      </button>
                    ))}
                  </div>
                  <div className={cn("flex items-center justify-between rounded-xl border p-4 transition-colors", change > 0 ? "border-accent/40 bg-accent-soft" : "border-border bg-sunken")}>
                    <span className="text-sm font-medium text-ink-muted">{cashPaise > 0 && cashPaise < remaining ? "Part payment, rest by another method" : "Change to give"}</span>
                    <span className={cn("font-mono text-3xl font-semibold", change > 0 ? "text-accent" : "text-ink-faint")}>{rupees(change)}</span>
                  </div>
                  <Button size="lg" className="w-full" onClick={() => takeCash(cashPaise || remaining)} disabled={remaining === 0}>
                    {cashPaise > 0 && cashPaise < remaining ? `Take ${rupees(cashPaise)} cash` : `Received ${rupees(cashPaise || remaining)}`} <Kbd className="border-primary-on/30 bg-primary-on/10 text-primary-on">Enter</Kbd>
                  </Button>
                </motion.div>
              )}

              {method === "upi" && (
                <motion.div key="upi" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="flex flex-col items-center gap-4 sm:flex-row sm:items-start">
                  <div className="rounded-2xl bg-white p-3 shadow-lift">
                    <QRCodeSVG value={upiLink} size={200} level="M" marginSize={1} title={`UPI payment of ${rupees(remaining)}`} />
                  </div>
                  <div className="flex-1 space-y-3">
                    <p className="text-sm text-ink-muted">Customer scans with any UPI app. Amount and payee are pre-filled.</p>
                    <p className="font-mono text-2xl font-semibold">{rupees(remaining)}</p>
                    <p className="text-xs text-ink-faint">Pay to <span className="font-mono">{upi.vpa}</span> · ref <span className="font-mono">{reference}</span></p>
                    <Input value={utr} onChange={(e) => setUtr(e.target.value.replace(/[^\w-]/g, ""))} placeholder="UTR / reference (optional)" className="font-mono" />
                    <Button size="lg" className="w-full" onClick={() => addTender({ method: "upi", amount: remaining, ...(utr ? { reference: utr } : {}) })} disabled={remaining === 0}>
                      <Check className="h-4 w-4" aria-hidden /> Payment received
                    </Button>
                  </div>
                </motion.div>
              )}

              {method === "card" && (
                <motion.div key="card" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="space-y-4">
                  <p className="text-sm text-ink-muted">Charge <span className="font-mono font-semibold text-ink">{rupees(remaining)}</span> on the card machine, then confirm.</p>
                  <Input value={last4} onChange={(e) => setLast4(e.target.value.replace(/\D/g, "").slice(0, 4))} inputMode="numeric" placeholder="Last 4 digits (optional)" className="font-mono text-lg tracking-[0.3em]" aria-label="Last four digits of card" />
                  <p className="text-xs text-ink-faint">Only the last four digits are ever stored (PCI-DSS).</p>
                  <Button size="lg" className="w-full" onClick={() => addTender({ method: "card", amount: remaining, ...(last4.length === 4 ? { cardLast4: last4 } : {}) })} disabled={remaining === 0}>
                    <Check className="h-4 w-4" aria-hidden /> Card approved
                  </Button>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>

        {/* Summary column */}
        <div className="flex flex-col rounded-xl border border-border bg-sunken p-4">
          <p className="text-xs font-medium uppercase tracking-wider text-ink-faint">Amount due</p>
          <p className="mt-1 font-mono text-4xl font-semibold">{rupees(remaining)}</p>

          {loyalty && loyalty.maxPoints > 0 && (
            <label className="mt-4 flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-accent/25 bg-accent-soft/60 p-3">
              <span className="text-sm">
                <span className="flex items-center gap-1.5 font-medium text-accent"><Crown className="h-4 w-4" aria-hidden /> Use points</span>
                <span className="text-xs text-ink-muted">{loyalty.maxPoints} pts = {rupees(loyalty.maxValue)}</span>
              </span>
              <Switch checked={usePoints} onCheckedChange={setUsePoints} disabled={tenders.length > 0} aria-label="Redeem loyalty points" />
            </label>
          )}

          <ul className="mt-4 flex-1 space-y-2" aria-label="Payments taken">
            {pointsValue > 0 && (
              <li className="flex items-center justify-between text-sm"><span className="text-ink-muted">Points</span><Money paise={pointsValue} className="font-mono" /></li>
            )}
            <AnimatePresence>
              {tenders.map((t, i) => (
                <motion.li key={i} initial={{ opacity: 0, x: 10 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0 }} className="flex items-center justify-between gap-2 text-sm">
                  <span className="flex items-center gap-2 uppercase text-ink-muted">
                    <Check className="h-4 w-4 text-success" aria-hidden /> {t.method}
                    {t.tendered && t.tendered > t.amount && <span className="normal-case text-ink-faint">(handed {rupees(t.tendered, { whole: true })})</span>}
                  </span>
                  <span className="flex items-center gap-1">
                    <Money paise={t.amount} className="font-mono" />
                    {!busy && (
                      <button type="button" onClick={() => setTenders((ts) => ts.filter((_, j) => j !== i))} className="grid h-7 w-7 cursor-pointer place-items-center rounded text-ink-faint hover:text-danger" aria-label="Remove payment">
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </span>
                </motion.li>
              ))}
            </AnimatePresence>
          </ul>

          {busy && <p className="mt-4 animate-pulse text-center text-sm text-primary" role="status">Recording sale…</p>}
          {!busy && remaining === 0 && tenders.length > 0 && (
            <Button className="mt-4" onClick={() => onComplete(tenders, pointsToRedeem)}>Complete sale</Button>
          )}
          {due === 0 && pointsValue > 0 && (
            <Button className="mt-4" onClick={() => onComplete([], pointsToRedeem)} loading={busy}>Complete with points</Button>
          )}
        </div>
      </div>
    </Dialog>
  );
}
