"use client";
import { useEffect } from "react";
import { motion } from "framer-motion";
import { Crown, Printer, QrCode, Timer } from "lucide-react";
import { Button, Kbd, rupees, EASE_OUT } from "@aisle/ui";
import type { Sale } from "@/lib/types";

/**
 * Post-payment screen. The CHANGE DUE is the biggest thing on it, because
 * that is the one number the cashier must act on before the customer leaves.
 */
export function SuccessOverlay({ sale, onNext }: { sale: Sale; onNext: () => void }) {
  const change = sale.payments.reduce((s, p) => s + (p.change ?? 0), 0);
  const tendered = sale.payments.find((p) => p.method === "cash")?.tendered;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Enter" || e.key === "Escape") {
        e.preventDefault();
        onNext();
      }
      if (e.key.toLowerCase() === "p") window.open(`/receipt/${sale._id}`, "_blank", "width=420,height=760");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onNext, sale._id]);

  return (
    <motion.div className="fixed inset-0 z-modal grid place-items-center bg-bg/85 backdrop-blur-md" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0.15 } }} role="dialog" aria-modal aria-label="Sale complete">
      <motion.div initial={{ scale: 0.94, y: 12 }} animate={{ scale: 1, y: 0, transition: { duration: 0.32, ease: EASE_OUT } }} className="flex w-full max-w-lg flex-col items-center px-6 text-center">
        {/* Animated check */}
        <svg viewBox="0 0 96 96" className="h-28 w-28" aria-hidden>
          <motion.circle cx="48" cy="48" r="44" fill="none" stroke="rgb(var(--c-primary))" strokeWidth="4" initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.5, ease: EASE_OUT }} />
          <motion.path d="M28 50 l13 13 l27 -29" fill="none" stroke="rgb(var(--c-primary))" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.35, delay: 0.35, ease: EASE_OUT }} />
        </svg>
        <p className="mt-4 font-mono text-sm text-ink-muted">{sale.billNumber}</p>
        <h2 className="mt-1 font-display text-3xl font-semibold tracking-tight">Paid {rupees(sale.grandTotal)}</h2>

        {change > 0 && (
          <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0, transition: { delay: 0.45 } }} className="mt-8 w-full rounded-2xl border border-accent/40 bg-accent-soft p-6">
            <p className="text-sm font-medium uppercase tracking-wider text-accent">Give change</p>
            <p className="mt-1 font-mono text-6xl font-semibold text-accent">{rupees(change)}</p>
            {tendered && <p className="mt-2 text-sm text-ink-muted">from {rupees(tendered, { whole: true })} cash</p>}
          </motion.div>
        )}

        <div className="mt-6 flex flex-wrap items-center justify-center gap-3 text-sm text-ink-muted">
          {sale.loyalty && sale.loyalty.pointsEarned > 0 && (
            <span className="inline-flex items-center gap-1.5"><Crown className="h-4 w-4 text-accent" aria-hidden /> +{sale.loyalty.pointsEarned} points</span>
          )}
          {sale.qrHandoff && (
            <span className="inline-flex items-center gap-1.5"><QrCode className="h-4 w-4 text-info" aria-hidden /> {sale.qrHandoff.itemsFromCart} items from cart</span>
          )}
          {sale.checkoutDurationSeconds !== undefined && (
            <span className="inline-flex items-center gap-1.5"><Timer className="h-4 w-4" aria-hidden /> {sale.checkoutDurationSeconds}s at the till</span>
          )}
        </div>

        <div className="mt-8 flex w-full gap-3">
          <Button variant="secondary" size="lg" className="flex-1" onClick={() => window.open(`/receipt/${sale._id}`, "_blank", "width=420,height=760")}>
            <Printer className="h-4 w-4" aria-hidden /> Receipt <Kbd>P</Kbd>
          </Button>
          <Button size="lg" className="flex-1" onClick={onNext} autoFocus>
            Next customer <Kbd className="border-primary-on/30 bg-primary-on/10 text-primary-on">Enter</Kbd>
          </Button>
        </div>
      </motion.div>
    </motion.div>
  );
}
