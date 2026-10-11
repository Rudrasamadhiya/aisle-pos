"use client";
import { AnimatePresence, motion } from "framer-motion";
import { BadgePercent, Crown, Gift, Layers, Minus, Plus, ShoppingBag, Sparkles, UserPlus, UserRound, X } from "lucide-react";
import { AnimatedNumber, Badge, Button, Kbd, Money, Tooltip, cn, rupees } from "@aisle/ui";
import type { ComputedBill } from "@aisle/core/client";
import { useBill } from "@/lib/bill-store";
import type { QuoteResult } from "@/lib/types";

const TIER_TONE = { bronze: "neutral", silver: "info", gold: "warning", platinum: "accent" } as const;

export function TotalsPanel({
  bill,
  quote,
  syncing,
  onPay,
  onCustomer,
  onHold,
  onBillDiscount,
  paying,
}: {
  bill: ComputedBill | null;
  quote: QuoteResult | null;
  syncing: boolean;
  onPay: () => void;
  onCustomer: () => void;
  onHold: () => void;
  onBillDiscount: () => void;
  paying: boolean;
}) {
  const customer = useBill((s) => s.customer);
  const setCustomer = useBill((s) => s.setCustomer);
  const bags = useBill((s) => s.bags);
  const setBags = useBill((s) => s.setBags);
  const lines = useBill((s) => s.lines);
  const empty = lines.length === 0;
  const units = lines.reduce((s, l) => s + l.quantity, 0);
  const blocked = Boolean(bill?.warnings.some((w) => w.severity === "error"));

  return (
    <aside className="flex w-[420px] shrink-0 flex-col border-l border-border bg-surface" aria-label="Bill summary">
      {/* Customer */}
      <div className="border-b border-border p-4">
        {customer ? (
          <div className="flex items-center gap-3">
            <span className="grid h-11 w-11 place-items-center rounded-full bg-primary/15 font-display text-base font-semibold text-primary">
              {(customer.name ?? "?").split(" ").map((w) => w[0]).slice(0, 2).join("")}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium text-ink">{customer.name ?? "Loyalty member"}</p>
              <p className="flex items-center gap-2 text-xs text-ink-muted">
                <span className="font-mono">{customer.phone.replace(/^(\+\d{2})(\d{2})\d{4}(\d{4})$/, "$1 $2xx xx$3")}</span>
                <Badge tone={TIER_TONE[customer.loyaltyTier]} className="capitalize">
                  <Crown className="h-3 w-3" aria-hidden /> {customer.loyaltyTier}
                </Badge>
              </p>
            </div>
            <div className="text-right">
              <p className="font-mono text-sm font-semibold text-accent">{customer.loyaltyPoints.toLocaleString("en-IN")}</p>
              <p className="text-[11px] text-ink-faint">points</p>
            </div>
            <Tooltip content="Detach customer">
              <button type="button" onClick={() => setCustomer(null)} className="grid h-8 w-8 cursor-pointer place-items-center rounded-md text-ink-faint hover:bg-raised hover:text-ink" aria-label="Detach customer">
                <X className="h-4 w-4" />
              </button>
            </Tooltip>
          </div>
        ) : (
          <button type="button" onClick={onCustomer} className="flex w-full cursor-pointer items-center gap-3 rounded-lg border border-dashed border-border p-3 text-left text-ink-muted transition-colors hover:border-primary/50 hover:text-ink">
            <span className="grid h-10 w-10 place-items-center rounded-full bg-raised">
              <UserPlus className="h-5 w-5" aria-hidden />
            </span>
            <span className="flex-1">
              <span className="block text-sm font-medium text-ink">Add loyalty member</span>
              <span className="block text-xs">Earn points on this bill</span>
            </span>
            <Kbd>F4</Kbd>
          </button>
        )}
      </div>

      {/* Breakdown */}
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 scrollbar-thin">
        <dl className="space-y-2 text-sm">
          <Row label={`Items (${lines.length} lines · ${units} units)`} value={bill ? <Money paise={bill.grossSubtotal} /> : "—"} />
          {bill && bill.discountTotal > 0 && <Row label="Discounts" value={<span className="text-accent">-<Money paise={bill.discountTotal} /></span>} />}
          {bill?.bagLine && <Row label={`Carry bags × ${bill.bagLine.quantity}`} value={<Money paise={bill.bagLine.lineTotal} />} />}
          <div className="my-2 h-px bg-border" />
          <Row muted label="Taxable value" value={bill ? <Money paise={bill.taxableTotal} /> : "—"} />
          <Row muted label="CGST" value={bill ? <Money paise={bill.cgstTotal} /> : "—"} />
          <Row muted label="SGST" value={bill ? <Money paise={bill.sgstTotal} /> : "—"} />
          {bill && bill.roundOff !== 0 && <Row muted label="Round off" value={<span>{bill.roundOff > 0 ? "+" : "-"}<Money paise={Math.abs(bill.roundOff)} /></span>} />}
        </dl>

        {bill && bill.totalSavings > 0 && (
          <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} className="flex items-center gap-2 rounded-lg bg-accent-soft px-3 py-2 text-sm text-accent">
            <Sparkles className="h-4 w-4" aria-hidden /> Customer saves <Money paise={bill.totalSavings} className="font-semibold" /> vs MRP
          </motion.div>
        )}

        <AnimatePresence>
          {quote?.appliedPromotions.map((p) => (
            <motion.div key={p.code} initial={{ opacity: 0, x: 12 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0 }} className="flex items-center gap-2 rounded-lg border border-primary/25 bg-primary/[0.07] px-3 py-2 text-sm">
              <Gift className="h-4 w-4 shrink-0 text-primary" aria-hidden />
              <span className="flex-1 text-ink">{p.name}</span>
              <span className="font-mono text-primary">-{rupees(p.discount)}</span>
            </motion.div>
          ))}
          {quote?.nudges.slice(0, 2).map((n) => (
            <motion.p key={n.message} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="flex items-center gap-2 text-xs text-ink-muted">
              <Sparkles className="h-3.5 w-3.5 text-info" aria-hidden /> {n.message}
            </motion.p>
          ))}
        </AnimatePresence>

        {/* Bags */}
        <div className="flex items-center justify-between rounded-lg border border-border bg-sunken px-3 py-2">
          <span className="flex items-center gap-2 text-sm text-ink-muted">
            <ShoppingBag className="h-4 w-4" aria-hidden /> Carry bags <span className="text-xs text-ink-faint">₹5 each</span>
          </span>
          <div className="flex items-center gap-1">
            <Button variant="ghost" size="icon-sm" onClick={() => setBags(bags - 1)} disabled={bags === 0} aria-label="One fewer bag">
              <Minus className="h-4 w-4" />
            </Button>
            <span className="w-6 text-center font-mono font-semibold tabular">{bags}</span>
            <Button variant="ghost" size="icon-sm" onClick={() => setBags(bags + 1)} aria-label="One more bag">
              <Plus className="h-4 w-4" />
            </Button>
          </div>
        </div>
      </div>

      {/* Total + actions */}
      <div className="border-t border-border bg-sunken/60 p-4">
        <div className="mb-4 flex items-end justify-between">
          <div>
            <p className="text-xs font-medium uppercase tracking-wider text-ink-faint">Total payable</p>
            <p className={cn("mt-0.5 text-[11px] transition-opacity", syncing ? "text-ink-faint opacity-100" : "opacity-0")} aria-live="polite">
              checking prices…
            </p>
          </div>
          <div className="font-mono text-5xl font-semibold leading-none tracking-tight text-ink" aria-live="polite" aria-atomic>
            ₹<AnimatedNumber value={(bill?.grandTotal ?? 0) / 100} format={(n) => n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} duration={0.35} />
          </div>
        </div>

        <div className="mb-3 grid grid-cols-3 gap-2">
          <Action icon={<Layers className="h-4 w-4" />} label="Park" k="F6" onClick={onHold} disabled={empty} />
          <Action icon={<BadgePercent className="h-4 w-4" />} label="Discount" k="F8" onClick={onBillDiscount} disabled={empty} />
          <Action icon={<UserRound className="h-4 w-4" />} label="Member" k="F4" onClick={onCustomer} />
        </div>

        <Button size="xl" className={cn("h-[72px] w-full text-xl", !empty && !blocked && "shadow-glow")} disabled={empty || blocked} loading={paying} onClick={onPay}>
          {blocked ? "Remove expired items to pay" : <>Pay {bill ? rupees(bill.grandTotal) : ""} <Kbd className="ml-1 border-primary-on/30 bg-primary-on/10 text-primary-on">F12</Kbd></>}
        </Button>
      </div>
    </aside>
  );
}

function Row({ label, value, muted }: { label: string; value: React.ReactNode; muted?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <dt className={muted ? "text-ink-faint" : "text-ink-muted"}>{label}</dt>
      <dd className={cn("font-mono tabular", muted ? "text-ink-muted" : "text-ink")}>{value}</dd>
    </div>
  );
}

function Action({ icon, label, k, onClick, disabled }: { icon: React.ReactNode; label: string; k: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} className="flex h-14 cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border border-border bg-raised text-xs font-medium text-ink-muted transition-colors hover:border-ink-faint/40 hover:text-ink disabled:cursor-not-allowed disabled:opacity-40">
      <span className="flex items-center gap-1.5">{icon} {label}</span>
      <Kbd className="h-4 text-[10px]">{k}</Kbd>
    </button>
  );
}
