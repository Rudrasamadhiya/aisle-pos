"use client";
import { AnimatePresence, motion } from "framer-motion";
import { AlertTriangle, BadgePercent, Minus, Plus, QrCode, Trash2 } from "lucide-react";
import { Kbd, Money, Tooltip, cn, lineEnter } from "@aisle/ui";
import type { ComputedBill } from "@aisle/core/client";
import { useBill, type BillLine } from "@/lib/bill-store";
import { Thumb } from "./thumb";

export function BillLines({ bill, onDiscount }: { bill: ComputedBill | null; onDiscount: (key: string) => void }) {
  const lines = useBill((s) => s.lines);
  const lastKey = useBill((s) => s.lastKey);
  const setQty = useBill((s) => s.setQty);
  const remove = useBill((s) => s.remove);

  if (lines.length === 0) return <EmptyBill />;

  const warningsByLine = new Map<number, { message: string; severity: string }[]>();
  for (const w of bill?.warnings ?? []) {
    if (!w.lineNo) continue;
    const list = warningsByLine.get(w.lineNo) ?? [];
    list.push(w);
    warningsByLine.set(w.lineNo, list);
  }

  return (
    <div className="min-h-0 flex-1 overflow-y-auto scrollbar-thin" role="table" aria-label="Bill items">
      <div role="row" className="sticky top-0 z-raised grid grid-cols-[28px_minmax(0,1fr)_132px_96px_108px_40px] items-center gap-3 border-b border-border bg-bg/95 px-4 py-2 text-[11px] font-medium uppercase tracking-wider text-ink-faint backdrop-blur">
        <span role="columnheader">#</span>
        <span role="columnheader">Item</span>
        <span role="columnheader" className="text-center">Qty</span>
        <span role="columnheader" className="text-right">Price</span>
        <span role="columnheader" className="text-right">Total</span>
        <span role="columnheader" className="sr-only">Actions</span>
      </div>
      <ul className="divide-y divide-border/70">
        <AnimatePresence initial={false}>
          {lines.map((line, i) => (
            <Row
              key={line.key}
              index={i}
              line={line}
              computed={bill?.lines[i]}
              warnings={warningsByLine.get(i + 1) ?? []}
              active={line.key === lastKey}
              onQty={(q) => setQty(line.key, q)}
              onRemove={() => remove(line.key)}
              onDiscount={() => onDiscount(line.key)}
            />
          ))}
        </AnimatePresence>
      </ul>
    </div>
  );
}

function Row({
  index,
  line,
  computed,
  warnings,
  active,
  onQty,
  onRemove,
  onDiscount,
}: {
  index: number;
  line: BillLine;
  computed: ComputedBill["lines"][number] | undefined;
  warnings: { message: string; severity: string }[];
  active: boolean;
  onQty: (q: number) => void;
  onRemove: () => void;
  onDiscount: () => void;
}) {
  const { card } = line;
  const overStock = card.stock.available < line.quantity;
  const discount = computed?.discount ?? line.lineDiscount;
  return (
    <motion.li
      layout="position"
      variants={lineEnter}
      initial="hidden"
      animate="show"
      exit="exit"
      role="row"
      className={cn(
        "group relative grid grid-cols-[28px_minmax(0,1fr)_132px_96px_108px_40px] items-center gap-3 px-4 py-2.5",
        active && "before:absolute before:inset-y-1 before:left-0 before:w-[3px] before:rounded-r before:bg-primary",
      )}
    >
      <span role="cell" className="font-mono text-xs text-ink-faint">
        {index + 1}
      </span>
      <div role="cell" className="flex min-w-0 items-center gap-3">
        <Thumb src={card.imageUrl} alt={card.imageAlt} />
        <div className="min-w-0">
          <p className="truncate text-[15px] font-medium text-ink" title={card.name}>
            {card.name}
          </p>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-faint">
            <span className="font-mono">{card.gtin ?? card.sku}</span>
            {line.capturedVia === "qr_handoff" && (
              <span className="inline-flex items-center gap-1 text-info">
                <QrCode className="h-3 w-3" aria-hidden /> from cart
              </span>
            )}
            {discount > 0 && (
              <span className="inline-flex items-center gap-1 text-accent">
                <BadgePercent className="h-3 w-3" aria-hidden /> -<Money paise={discount} />
                {computed?.discountReason && <span className="max-w-[180px] truncate">· {computed.discountReason}</span>}
              </span>
            )}
            {overStock && (
              <span className="inline-flex items-center gap-1 text-warning">
                <AlertTriangle className="h-3 w-3" aria-hidden /> only {card.stock.available} on record
              </span>
            )}
            {warnings.map((w) => (
              <span key={w.message} className={cn("inline-flex items-center gap-1", w.severity === "error" ? "text-danger" : "text-warning")}>
                <AlertTriangle className="h-3 w-3" aria-hidden /> {w.message}
              </span>
            ))}
          </div>
        </div>
      </div>

      <div role="cell" className="flex items-center justify-center">
        <div className="flex items-center rounded-lg border border-border bg-sunken">
          <button type="button" onClick={() => onQty(line.quantity - 1)} className="grid h-9 w-9 cursor-pointer place-items-center rounded-l-lg text-ink-muted transition-colors hover:bg-raised hover:text-ink" aria-label={`Decrease quantity of ${card.name}`}>
            <Minus className="h-4 w-4" />
          </button>
          <motion.span key={line.quantity} initial={{ scale: 1.35, color: "rgb(var(--c-primary))" }} animate={{ scale: 1, color: "rgb(var(--c-ink))" }} className="w-10 text-center font-mono text-base font-semibold tabular" aria-label={`Quantity ${line.quantity}`}>
            {line.quantity}
          </motion.span>
          <button type="button" onClick={() => onQty(line.quantity + 1)} className="grid h-9 w-9 cursor-pointer place-items-center rounded-r-lg text-ink-muted transition-colors hover:bg-raised hover:text-ink" aria-label={`Increase quantity of ${card.name}`}>
            <Plus className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div role="cell" className="text-right">
        <Money paise={card.price} className="font-mono text-sm text-ink-muted" />
        {card.mrp > card.price && (
          <div>
            <Money paise={card.mrp} strike className="font-mono text-[11px]" />
          </div>
        )}
      </div>

      <div role="cell" className="text-right">
        <Money paise={computed?.lineTotal ?? card.price * line.quantity} className="font-mono text-base font-semibold text-ink" />
      </div>

      <div role="cell" className="flex flex-col items-center gap-0.5 opacity-60 transition-opacity group-hover:opacity-100">
        <Tooltip content="Discount this line">
          <button type="button" onClick={onDiscount} className="grid h-7 w-7 cursor-pointer place-items-center rounded-md text-ink-muted hover:bg-raised hover:text-accent" aria-label={`Discount ${card.name}`}>
            <BadgePercent className="h-4 w-4" />
          </button>
        </Tooltip>
        <Tooltip content="Remove line">
          <button type="button" onClick={onRemove} className="grid h-7 w-7 cursor-pointer place-items-center rounded-md text-ink-muted hover:bg-danger/15 hover:text-danger" aria-label={`Remove ${card.name}`}>
            <Trash2 className="h-4 w-4" />
          </button>
        </Tooltip>
      </div>
    </motion.li>
  );
}

/** Idle state: an animated scanner sweeping a barcode, plus the three ways in. */
function EmptyBill() {
  return (
    <div className="grid flex-1 place-items-center px-6">
      <div className="flex flex-col items-center text-center">
        <div className="relative h-36 w-64 overflow-hidden rounded-2xl border border-border bg-surface p-5 shadow-lift" style={{ ["--scan-h" as string]: "104px" }}>
          <svg viewBox="0 0 220 96" className="h-full w-full" aria-hidden>
            {Array.from({ length: 46 }, (_, i) => {
              const w = [1, 2, 1, 3, 1, 2, 2, 1][i % 8]!;
              return <rect key={i} x={6 + i * 4.6} y={4} width={w * 1.1} height={i % 11 === 0 ? 88 : 78} fill="rgb(var(--c-ink))" opacity={0.85} />;
            })}
          </svg>
          <div className="absolute inset-x-3 top-4 h-0.5 rounded-full bg-primary shadow-[0_0_16px_4px_rgb(var(--c-primary)/0.7)] motion-safe:animate-[aisle-scanline_2.4s_cubic-bezier(0.45,0,0.55,1)_infinite]" />
        </div>
        <h2 className="mt-8 font-display text-2xl font-semibold tracking-tight">Ready for the next customer</h2>
        <p className="mt-2 max-w-md text-ink-muted">Scan an item, or scan the QR on the shopper&apos;s phone to bring their whole cart onto the bill at once.</p>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-3 text-sm text-ink-muted">
          <span className="inline-flex items-center gap-2"><Kbd>F2</Kbd> find by name</span>
          <span className="inline-flex items-center gap-2"><Kbd>F3</Kbd> camera scan</span>
          <span className="inline-flex items-center gap-2"><Kbd>F4</Kbd> loyalty member</span>
          <span className="inline-flex items-center gap-2"><Kbd>F1</Kbd> all shortcuts</span>
        </div>
      </div>
    </div>
  );
}
