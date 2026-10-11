"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import useSWR from "swr";
import { Ban, KeyRound, Layers, MapPin, Phone, Printer, Search, ShieldCheck, UserRound } from "lucide-react";
import { Badge, Button, Dialog, EmptyState, Field, Input, Kbd, Money, Skeleton, Spinner, cn, formatTime, rupees, timeAgo, toast } from "@aisle/ui";
import { api, ApiError, swrFetcher } from "@/lib/api";
import type { ProductCard, TillCustomer } from "@/lib/types";
import { Thumb } from "./thumb";

// ---------------------------------------------------------------------------
// Supervisor approval — a manager types their code and PIN on this screen.
// ---------------------------------------------------------------------------
export function ApprovalDialog({ open, reasons, onCancel, onApprove }: { open: boolean; reasons: string[]; onCancel: () => void; onApprove: (a: { employeeCode: string; pin: string }) => void }) {
  const [code, setCode] = useState("");
  const [pin, setPin] = useState("");
  useEffect(() => {
    if (open) {
      setCode("");
      setPin("");
    }
  }, [open]);
  return (
    <Dialog
      open={open}
      onOpenChange={(v) => !v && onCancel()}
      title={<span className="flex items-center gap-2"><ShieldCheck className="h-5 w-5 text-warning" aria-hidden /> Supervisor approval</span>}
      description="A manager must approve this action. It is recorded against their ID."
      size="sm"
      footer={
        <>
          <Button variant="ghost" onClick={onCancel}>Cancel</Button>
          <Button onClick={() => onApprove({ employeeCode: code.trim().toUpperCase(), pin })} disabled={code.length < 4 || pin.length < 4}>Approve</Button>
        </>
      }
    >
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (code && pin) onApprove({ employeeCode: code.trim().toUpperCase(), pin }); }}>
        {reasons.length > 0 && (
          <ul className="space-y-1 rounded-lg border border-warning/25 bg-warning/10 p-3 text-sm text-warning">
            {reasons.map((r) => <li key={r}>• {r}</li>)}
          </ul>
        )}
        <Field label="Manager code">{(id) => <Input id={id} autoFocus value={code} onChange={(e) => setCode(e.target.value)} placeholder="EMP-1002" leading={<UserRound className="h-4 w-4" />} className="font-mono" />}</Field>
        <Field label="PIN">{(id) => <Input id={id} type="password" inputMode="numeric" maxLength={8} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))} leading={<KeyRound className="h-4 w-4" />} className="font-mono tracking-[0.4em]" />}</Field>
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Attach a loyalty member by phone.
// ---------------------------------------------------------------------------
export function CustomerDialog({ open, onClose, onAttach }: { open: boolean; onClose: () => void; onAttach: (c: TillCustomer) => void }) {
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (open) {
      setPhone("");
      setError(null);
    }
  }, [open]);
  async function find() {
    setBusy(true);
    setError(null);
    try {
      const { customer } = await api<{ customer: TillCustomer }>(`/api/customers?phone=${encodeURIComponent(phone)}`);
      onAttach(customer);
      toast.success(`${customer.name ?? "Member"} attached · ${customer.loyaltyPoints} points`);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Lookup failed");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()} title="Loyalty member" description="Ask for their mobile number." size="sm"
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button onClick={find} loading={busy} disabled={phone.replace(/\D/g, "").length < 10}>Attach</Button></>}>
      <form onSubmit={(e) => { e.preventDefault(); void find(); }}>
        <Field label="Mobile number" error={error} hint="Demo member: 98765 43210">
          {(id, d) => <Input id={id} aria-describedby={d} autoFocus type="tel" inputMode="numeric" value={phone} invalid={Boolean(error)} onChange={(e) => setPhone(e.target.value)} placeholder="98765 43210" leading={<Phone className="h-4 w-4" />} className="font-mono" />}
        </Field>
      </form>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Find a product by name (no barcode, damaged label, loose produce).
// ---------------------------------------------------------------------------
export function LookupDialog({ open, initialQuery, onClose, onPick }: { open: boolean; initialQuery: string; onClose: () => void; onPick: (card: ProductCard) => void }) {
  const [q, setQ] = useState(initialQuery);
  const [debounced, setDebounced] = useState(initialQuery);
  const [cursor, setCursor] = useState(0);
  useEffect(() => {
    if (open) {
      setQ(initialQuery);
      setDebounced(initialQuery);
      setCursor(0);
    }
  }, [open, initialQuery]);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(q.trim()), 180);
    return () => clearTimeout(t);
  }, [q]);
  const { data, isLoading } = useSWR<{ results: ProductCard[] }>(open && debounced.length >= 2 ? `/api/search?q=${encodeURIComponent(debounced)}` : null, swrFetcher, { keepPreviousData: true });
  const results = data?.results ?? [];
  const listRef = useRef<HTMLUListElement>(null);

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()} title="Find a product" description="Search by name, brand or barcode. ↑↓ to move, Enter to add." size="lg">
      <Input
        autoFocus
        value={q}
        onChange={(e) => { setQ(e.target.value); setCursor(0); }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") { e.preventDefault(); setCursor((c) => Math.min(c + 1, results.length - 1)); }
          if (e.key === "ArrowUp") { e.preventDefault(); setCursor((c) => Math.max(c - 1, 0)); }
          if (e.key === "Enter" && results[cursor]) { e.preventDefault(); onPick(results[cursor]!); }
        }}
        placeholder="e.g. amul butter, maggi, 8901…"
        leading={<Search className="h-4 w-4" />}
        trailing={isLoading ? <Spinner className="h-4 w-4" /> : null}
      />
      <ul ref={listRef} className="mt-4 max-h-[52vh] space-y-1 overflow-y-auto scrollbar-thin" role="listbox" aria-label="Results">
        {debounced.length < 2 && <li className="py-10 text-center text-sm text-ink-faint">Type at least two letters</li>}
        {debounced.length >= 2 && !isLoading && results.length === 0 && (
          <li><EmptyState icon={<Search className="h-6 w-6" />} title="No matches" description="Check the spelling, or scan the barcode instead." /></li>
        )}
        {results.map((r, i) => (
          <li key={r.id} role="option" aria-selected={i === cursor}>
            <button
              type="button"
              onMouseEnter={() => setCursor(i)}
              onClick={() => onPick(r)}
              disabled={r.stock.state === "out_of_stock"}
              className={cn("flex w-full cursor-pointer items-center gap-3 rounded-lg p-2 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-50", i === cursor ? "bg-raised" : "hover:bg-raised/60")}
            >
              <Thumb src={r.imageUrl} alt={r.imageAlt} size={48} />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium text-ink">{r.name}</span>
                <span className="flex items-center gap-2 text-xs text-ink-faint">
                  <span className="font-mono">{r.gtin ?? r.sku}</span>
                  {r.location && <span className="inline-flex items-center gap-1"><MapPin className="h-3 w-3" aria-hidden />{r.location.shelfCode}</span>}
                </span>
              </span>
              <Badge tone={r.stock.state === "in_stock" ? "success" : r.stock.state === "low" ? "warning" : "danger"}>
                {r.stock.state === "out_of_stock" ? "Out" : `${r.stock.available} left`}
              </Badge>
              <Money paise={r.price} className="w-20 text-right font-mono font-semibold" />
            </button>
          </li>
        ))}
      </ul>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Discount (line or whole bill). Large discounts trigger approval at checkout.
// ---------------------------------------------------------------------------
export function DiscountDialog({ open, title, base, current, onClose, onApply }: { open: boolean; title: string; base: number; current: number; onClose: () => void; onApply: (amount: number, reason: string) => void }) {
  const [mode, setMode] = useState<"pct" | "amt">("pct");
  const [value, setValue] = useState("");
  const [reason, setReason] = useState("Customer goodwill");
  useEffect(() => {
    if (open) {
      setMode("pct");
      setValue(current ? String(current / 100) : "");
    }
  }, [open, current]);
  const n = Number(value) || 0;
  const amount = Math.min(base, Math.round(mode === "pct" ? (base * n) / 100 : n * 100));
  const pct = base > 0 ? (amount / base) * 100 : 0;
  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()} title={title} description={`On ${rupees(base)}`} size="sm"
      footer={<><Button variant="ghost" onClick={() => onApply(0, "")}>Remove discount</Button><Button onClick={() => onApply(amount, reason)} disabled={amount <= 0}>Apply −{rupees(amount)}</Button></>}>
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-2">
          {(["pct", "amt"] as const).map((m) => (
            <button key={m} type="button" onClick={() => setMode(m)} className={cn("h-10 cursor-pointer rounded-md border text-sm font-medium", mode === m ? "border-primary bg-primary/10 text-primary" : "border-border text-ink-muted")}>
              {m === "pct" ? "Percent %" : "Amount ₹"}
            </button>
          ))}
        </div>
        <Field label={mode === "pct" ? "Percent off" : "Rupees off"}>{(id) => <Input id={id} autoFocus inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value.replace(/[^\d.]/g, ""))} className="font-mono text-lg" />}</Field>
        <div className="flex flex-wrap gap-2">
          {[5, 10, 15, 20].map((p) => (
            <button key={p} type="button" onClick={() => { setMode("pct"); setValue(String(p)); }} className="rounded-md border border-border px-3 py-1 font-mono text-xs text-ink-muted hover:text-ink">{p}%</button>
          ))}
        </div>
        <Field label="Reason">{(id) => <Input id={id} value={reason} onChange={(e) => setReason(e.target.value)} />}</Field>
        {pct > 10 && <p className="rounded-md bg-warning/10 p-2 text-xs text-warning">Above 10% — a supervisor will be asked to approve at payment.</p>}
      </div>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Parked bills.
// ---------------------------------------------------------------------------
interface HeldRow { _id: string; label: string; itemCount: number; estimatedTotal: number; createdAt: string; registerId: string }
export function HeldDialog({ open, onClose, onResume }: { open: boolean; onClose: () => void; onResume: (id: string) => void }) {
  const { data, isLoading } = useSWR<{ held: HeldRow[] }>(open ? "/api/held" : null, swrFetcher);
  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()} title="Parked bills" description="Bills set aside while a customer fetched something. Any till can resume them." size="md">
      {isLoading && <div className="space-y-2">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-16" />)}</div>}
      {data && data.held.length === 0 && <EmptyState icon={<Layers className="h-6 w-6" />} title="Nothing parked" description="Press F6 during a sale to park it." />}
      <ul className="space-y-2">
        {data?.held.map((h) => (
          <li key={h._id}>
            <button type="button" onClick={() => onResume(h._id)} className="flex w-full cursor-pointer items-center gap-4 rounded-lg border border-border p-3 text-left transition-colors hover:border-primary/50 hover:bg-raised">
              <span className="grid h-10 w-10 place-items-center rounded-lg bg-accent-soft text-accent"><Layers className="h-5 w-5" aria-hidden /></span>
              <span className="flex-1">
                <span className="block font-medium text-ink">{h.label}</span>
                <span className="text-xs text-ink-faint">{h.itemCount} lines · parked {timeAgo(h.createdAt)}</span>
              </span>
              <Money paise={h.estimatedTotal} className="font-mono font-semibold" />
            </button>
          </li>
        ))}
      </ul>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Recent bills: reprint or void.
// ---------------------------------------------------------------------------
interface RecentRow { _id: string; billNumber: string; grandTotal: number; status: string; completedAt: string; payments: Array<{ method: string }> }
export function RecentDialog({ open, onClose, onVoid }: { open: boolean; onClose: () => void; onVoid: (id: string, billNumber: string) => void }) {
  const { data, isLoading } = useSWR<{ sales: RecentRow[] }>(open ? "/api/sales" : null, swrFetcher);
  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()} title="Bills on this till" description="Reprint a receipt, or void a bill from this shift." size="lg">
      {isLoading && <div className="space-y-2">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-12" />)}</div>}
      {data && data.sales.length === 0 && <EmptyState title="No bills yet this shift" />}
      <ul className="divide-y divide-border">
        {data?.sales.map((s) => (
          <li key={s._id} className="flex items-center gap-4 py-2.5">
            <span className="w-16 font-mono text-xs text-ink-faint">{s.completedAt ? formatTime(s.completedAt) : "—"}</span>
            <span className="flex-1 font-mono text-sm">{s.billNumber}</span>
            <span className="hidden gap-1 sm:flex">{s.payments.map((p, i) => <Badge key={i} className="uppercase">{p.method}</Badge>)}</span>
            {s.status !== "completed" && <Badge tone="danger" className="capitalize">{s.status}</Badge>}
            <Money paise={s.grandTotal} className="w-24 text-right font-mono font-semibold" />
            <Button variant="ghost" size="icon-sm" aria-label={`Reprint ${s.billNumber}`} onClick={() => window.open(`/receipt/${s._id}`, "_blank", "width=420,height=760")}>
              <Printer className="h-4 w-4" />
            </Button>
            <Button variant="ghost" size="icon-sm" aria-label={`Void ${s.billNumber}`} disabled={s.status !== "completed"} onClick={() => onVoid(s._id, s.billNumber)}>
              <Ban className="h-4 w-4" />
            </Button>
          </li>
        ))}
      </ul>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Shortcut reference.
// ---------------------------------------------------------------------------
const SHORTCUTS: Array<[string, string]> = [
  ["Enter", "Add scanned / typed item"],
  ["6*<barcode>", "Ring up six of an item"],
  ["F2", "Find product by name"],
  ["F3", "Scan with camera"],
  ["F4", "Attach loyalty member"],
  ["F6", "Park this bill"],
  ["F7", "Parked bills"],
  ["F8", "Bill discount"],
  ["F9", "Recent bills / void"],
  ["F10", "Shift & close drawer"],
  ["F12", "Take payment"],
  ["+ / −", "Change qty of last item"],
  ["Delete", "Remove last item"],
  ["Esc", "Close dialog / clear"],
];
export function ShortcutsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const rows = useMemo(() => SHORTCUTS, []);
  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()} title="Keyboard shortcuts" description="The till is built to run without a mouse." size="md">
      <dl className="grid grid-cols-1 gap-x-8 gap-y-2 sm:grid-cols-2">
        {rows.map(([k, label]) => (
          <div key={k} className="flex items-center justify-between gap-3 border-b border-border/60 py-1.5">
            <dt className="text-sm text-ink-muted">{label}</dt>
            <dd><Kbd className="min-w-8 px-1.5">{k}</Kbd></dd>
          </div>
        ))}
      </dl>
    </Dialog>
  );
}
