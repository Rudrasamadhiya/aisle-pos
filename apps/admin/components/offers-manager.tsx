"use client";
import { useEffect, useMemo, useState } from "react";
import useSWR from "swr";
import { motion } from "framer-motion";
import { CalendarRange, Crown, Gift, Pause, Play, Plus, Search, Square, Tag, X } from "lucide-react";
import { Badge, Button, Card, Dialog, EmptyState, Field, Input, Skeleton, Switch, cn, fadeUp, formatDate, rupees, rupeesCompact, stagger, toast } from "@aisle/ui";
import { api, ApiError, swrFetcher } from "@/lib/api";
import { PageHeader } from "./shell";
import { Thumb } from "./thumb";

type Kind = "percentage_off" | "flat_off" | "buy_x_get_y" | "bundle_price" | "threshold_discount";
interface Offer {
  _id: string;
  code: string;
  name: string;
  kind: Kind;
  status: "live" | "scheduled" | "paused" | "expired" | "exhausted";
  scopeLabel: string;
  benefit: { percentOff?: number; flatOff?: number; buyQuantity?: number; getQuantity?: number; bundlePrice?: number; maxDiscount?: number };
  scope: { minQuantity?: number; minBillValue?: number };
  validFrom: string;
  validTo: string;
  requiresLoyaltyTier?: string | null;
  discountGiven: number;
  billsUsedOn: number;
  isActive: boolean;
}

const KINDS: Array<{ id: Kind; title: string; example: string }> = [
  { id: "percentage_off", title: "% off", example: "10% off all chocolates" },
  { id: "flat_off", title: "₹ off", example: "₹20 off any shampoo" },
  { id: "buy_x_get_y", title: "Buy X get Y", example: "Buy 2 get 1 free on biscuits" },
  { id: "bundle_price", title: "Bundle price", example: "Any 3 Maggi for ₹150" },
  { id: "threshold_discount", title: "Bill over ₹X", example: "₹100 off on bills above ₹1,500" },
];

function benefitText(o: Offer) {
  const b = o.benefit;
  switch (o.kind) {
    case "percentage_off": return `${b.percentOff}% off${b.maxDiscount ? ` (max ${rupees(b.maxDiscount, { whole: true })})` : ""}`;
    case "flat_off": return `${rupees(b.flatOff ?? 0, { whole: true })} off`;
    case "buy_x_get_y": return `Buy ${b.buyQuantity} get ${b.getQuantity} free`;
    case "bundle_price": return `Any ${o.scope.minQuantity} for ${rupees(b.bundlePrice ?? 0, { whole: true })}`;
    case "threshold_discount": return `${b.flatOff ? rupees(b.flatOff, { whole: true }) : `${b.percentOff}%`} off above ${rupees(o.scope.minBillValue ?? 0, { whole: true })}`;
  }
}

const STATUS_TONE = { live: "success", scheduled: "info", paused: "neutral", expired: "neutral", exhausted: "warning" } as const;

export function OffersManager() {
  const { data, mutate, isLoading } = useSWR<{ offers: Offer[] }>("/api/offers", swrFetcher);
  const [creating, setCreating] = useState(false);

  async function patch(o: Offer, body: Record<string, unknown>, msg: string) {
    try {
      await api(`/api/offers/${o._id}`, { method: "PATCH", body });
      toast.success(msg);
      void mutate();
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "Update failed");
    }
  }

  const offers = data?.offers ?? [];
  const live = offers.filter((o) => o.status === "live");
  const totalGiven = offers.reduce((s, o) => s + o.discountGiven, 0);

  return (
    <div>
      <PageHeader
        eyebrow="Marketing"
        title="Offers"
        description="Promotions apply automatically at every till and in the shopper app, and show on the receipt. Changes take effect on the next bill."
        actions={<Button onClick={() => setCreating(true)}><Plus className="h-4 w-4" aria-hidden /> New offer</Button>}
      />

      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <Card className="p-5"><p className="text-sm text-ink-muted">Running now</p><p className="mt-1 font-display text-3xl font-semibold">{live.length}</p></Card>
        <Card className="p-5"><p className="text-sm text-ink-muted">Bills with an offer</p><p className="mt-1 font-display text-3xl font-semibold">{offers.reduce((s, o) => s + o.billsUsedOn, 0).toLocaleString("en-IN")}</p></Card>
        <Card className="p-5"><p className="text-sm text-ink-muted">Discount given to customers</p><p className="mt-1 font-display text-3xl font-semibold">{rupeesCompact(totalGiven)}</p></Card>
      </div>

      {isLoading && <Skeleton className="h-64 rounded-xl" />}
      {!isLoading && offers.length === 0 && <Card><EmptyState icon={<Tag className="h-6 w-6" />} title="No offers yet" description="Create one to start driving footfall." action={<Button onClick={() => setCreating(true)}>New offer</Button>} /></Card>}

      <motion.ul variants={stagger(0.04)} initial="hidden" animate="show" className="space-y-3">
        {offers.map((o) => (
          <motion.li key={o._id} variants={fadeUp}>
            <Card className={cn("flex flex-col gap-4 p-4 md:flex-row md:items-center", o.status !== "live" && "opacity-75")}>
              <span className={cn("grid h-12 w-12 shrink-0 place-items-center rounded-xl", o.status === "live" ? "bg-primary/15 text-primary" : "bg-raised text-ink-faint")}>
                <Gift className="h-6 w-6" aria-hidden />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="font-medium">{o.name}</p>
                  <Badge tone={STATUS_TONE[o.status]} dot className="capitalize">{o.status}</Badge>
                  {o.requiresLoyaltyTier && <Badge tone="accent" className="capitalize"><Crown className="h-3 w-3" aria-hidden /> {o.requiresLoyaltyTier}+ members</Badge>}
                </div>
                <p className="mt-1 text-sm text-ink-muted">{benefitText(o)} · {o.scopeLabel}</p>
                <p className="mt-1 flex items-center gap-1.5 text-xs text-ink-faint"><CalendarRange className="h-3.5 w-3.5" aria-hidden /> {formatDate(o.validFrom)} – {formatDate(o.validTo, { day: "numeric", month: "short", year: "numeric" })} · <span className="font-mono">{o.code}</span></p>
              </div>
              <div className="grid grid-cols-2 gap-6 text-right md:w-56">
                <div><p className="text-xs text-ink-faint">Bills</p><p className="font-mono">{o.billsUsedOn.toLocaleString("en-IN")}</p></div>
                <div><p className="text-xs text-ink-faint">Given away</p><p className="font-mono">{rupeesCompact(o.discountGiven)}</p></div>
              </div>
              <div className="flex gap-2">
                {o.status !== "expired" && (
                  <Button variant="secondary" size="sm" onClick={() => patch(o, { isActive: !o.isActive }, o.isActive ? "Offer paused" : "Offer resumed")}>
                    {o.isActive ? <><Pause className="h-4 w-4" aria-hidden /> Pause</> : <><Play className="h-4 w-4" aria-hidden /> Resume</>}
                  </Button>
                )}
                {o.status !== "expired" && (
                  <Button variant="ghost" size="sm" onClick={() => patch(o, { endNow: true }, "Offer ended")}><Square className="h-4 w-4" aria-hidden /> End</Button>
                )}
              </div>
            </Card>
          </motion.li>
        ))}
      </motion.ul>

      <NewOfferDialog open={creating} onClose={() => setCreating(false)} onCreated={() => { setCreating(false); void mutate(); }} />
    </div>
  );
}

const today = () => new Date().toISOString().slice(0, 10);
const plusDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

function NewOfferDialog({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: () => void }) {
  const { data: cats } = useSWR<{ categories: Array<{ _id: string; name: string }> }>(open ? "/api/categories" : null, swrFetcher);
  const [kind, setKind] = useState<Kind>("percentage_off");
  const [name, setName] = useState("");
  const [categoryIds, setCategoryIds] = useState<string[]>([]);
  const [products, setProducts] = useState<Array<{ id: string; name: string; imageUrl: string | null }>>([]);
  const [n1, setN1] = useState("");
  const [n2, setN2] = useState("");
  const [n3, setN3] = useState("");
  const [from, setFrom] = useState(today());
  const [to, setTo] = useState(plusDays(14));
  const [tier, setTier] = useState("");
  const [stackable, setStackable] = useState(false);
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState("");
  const { data: found } = useSWR<{ results: Array<{ id: string; name: string; imageUrl: string | null }> }>(q.length >= 2 ? `/api/offers/search-products?q=${encodeURIComponent(q)}` : null, swrFetcher);

  useEffect(() => {
    if (open) {
      setKind("percentage_off");
      setName("");
      setCategoryIds([]);
      setProducts([]);
      setN1("");
      setN2("");
      setN3("");
      setFrom(today());
      setTo(plusDays(14));
      setTier("");
      setStackable(false);
      setQ("");
    }
  }, [open]);

  const paise = (s: string) => Math.round((Number(s) || 0) * 100);
  const needsScope = kind !== "threshold_discount";
  const usesProducts = kind === "bundle_price";

  const body = useMemo(() => {
    const b: Record<string, unknown> = { name, kind, validFrom: new Date(`${from}T00:00:00+05:30`).toISOString(), validTo: new Date(`${to}T23:59:59+05:30`).toISOString(), stackable, requiresLoyaltyTier: tier || null };
    if (needsScope && !usesProducts) b.categoryIds = categoryIds;
    if (products.length) b.productIds = products.map((p) => p.id);
    if (kind === "percentage_off") Object.assign(b, { percentOff: Number(n1), ...(n2 ? { maxDiscount: paise(n2) } : {}) });
    if (kind === "flat_off") Object.assign(b, { flatOff: paise(n1) });
    if (kind === "buy_x_get_y") Object.assign(b, { buyQuantity: Number(n1), getQuantity: Number(n2) });
    if (kind === "bundle_price") Object.assign(b, { minQuantity: Number(n1), bundlePrice: paise(n2) });
    if (kind === "threshold_discount") Object.assign(b, { minBillValue: paise(n1), ...(n2 ? { flatOff: paise(n2) } : {}), ...(n3 ? { percentOff: Number(n3) } : {}) });
    return b;
  }, [name, kind, from, to, stackable, tier, needsScope, usesProducts, categoryIds, products, n1, n2, n3]);

  async function create() {
    setBusy(true);
    try {
      await api("/api/offers", { body });
      toast.success("Offer created — it applies from the next bill");
      onCreated();
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "Could not create the offer");
    } finally {
      setBusy(false);
    }
  }

  const numField = (label: string, val: string, set: (v: string) => void, prefix?: string, hint?: string) => (
    <Field label={label} hint={hint}>{(id, d) => <Input id={id} aria-describedby={d} inputMode="decimal" value={val} onChange={(e) => set(e.target.value.replace(/[^\d.]/g, ""))} leading={prefix ? <span className="font-mono">{prefix}</span> : undefined} className="font-mono" />}</Field>
  );

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()} title="New offer" description="Applies automatically at the till — cashiers never type a code." size="xl"
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button onClick={create} loading={busy} disabled={name.trim().length < 3}>Create offer</Button></>}>
      <div className="space-y-5">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-5" role="radiogroup" aria-label="Offer type">
          {KINDS.map((k) => (
            <button key={k.id} type="button" role="radio" aria-checked={kind === k.id} onClick={() => { setKind(k.id); setN1(""); setN2(""); setN3(""); }}
              className={cn("cursor-pointer rounded-lg border p-3 text-left transition-colors", kind === k.id ? "border-primary bg-primary/10" : "border-border hover:bg-raised")}>
              <p className="text-sm font-medium">{k.title}</p>
              <p className="mt-0.5 text-[11px] leading-tight text-ink-faint">{k.example}</p>
            </button>
          ))}
        </div>

        <Field label="Offer name" required hint="Shown to shoppers and printed on the receipt">{(id, d) => <Input id={id} aria-describedby={d} value={name} onChange={(e) => setName(e.target.value)} placeholder={KINDS.find((k) => k.id === kind)?.example} />}</Field>

        <div className="grid gap-4 sm:grid-cols-3">
          {kind === "percentage_off" && <>{numField("Percent off", n1, setN1, "%")}{numField("Max discount per bill", n2, setN2, "₹", "Optional cap")}</>}
          {kind === "flat_off" && numField("Rupees off", n1, setN1, "₹", "Once per bill, across the matching items")}
          {kind === "buy_x_get_y" && <>{numField("Buy", n1, setN1, undefined, "e.g. 2")}{numField("Get free", n2, setN2, undefined, "Cheapest items are free")}</>}
          {kind === "bundle_price" && <>{numField("Bundle size", n1, setN1, undefined, "e.g. 3 items")}{numField("Bundle price", n2, setN2, "₹")}</>}
          {kind === "threshold_discount" && <>{numField("Minimum bill", n1, setN1, "₹")}{numField("Rupees off", n2, setN2, "₹")}{numField("or Percent off", n3, setN3, "%")}</>}
        </div>

        {needsScope && !usesProducts && (
          <Field label="Applies to categories" required>
            {(id) => (
              <div id={id} className="flex max-h-40 flex-wrap gap-2 overflow-y-auto rounded-lg border border-border p-3">
                {cats?.categories.map((c) => {
                  const on = categoryIds.includes(c._id);
                  return (
                    <button key={c._id} type="button" aria-pressed={on} onClick={() => setCategoryIds((ids) => (on ? ids.filter((x) => x !== c._id) : [...ids, c._id]))}
                      className={cn("cursor-pointer rounded-full border px-3 py-1 text-xs", on ? "border-primary bg-primary/15 text-primary" : "border-border text-ink-muted hover:text-ink")}>
                      {c.name}
                    </button>
                  );
                })}
              </div>
            )}
          </Field>
        )}

        {usesProducts && (
          <Field label="Products in the bundle" required>
            {(id) => (
              <div id={id} className="space-y-2">
                <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search products, e.g. maggi" leading={<Search className="h-4 w-4" />} />
                {found && q.length >= 2 && (
                  <ul className="max-h-40 overflow-y-auto rounded-lg border border-border">
                    {found.results.map((r) => (
                      <li key={r.id}>
                        <button type="button" onClick={() => { if (!products.some((p) => p.id === r.id)) setProducts((ps) => [...ps, r]); setQ(""); }} className="flex w-full cursor-pointer items-center gap-2 px-3 py-1.5 text-left text-sm hover:bg-raised">
                          <Thumb src={r.imageUrl} alt={r.name} size={28} /> {r.name}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                <div className="flex flex-wrap gap-2">
                  {products.map((p) => (
                    <span key={p.id} className="inline-flex items-center gap-1.5 rounded-full border border-border bg-raised py-1 pl-1 pr-2 text-xs">
                      <Thumb src={p.imageUrl} alt={p.name} size={20} /> {p.name}
                      <button type="button" onClick={() => setProducts((ps) => ps.filter((x) => x.id !== p.id))} aria-label={`Remove ${p.name}`} className="cursor-pointer text-ink-faint hover:text-danger"><X className="h-3 w-3" /></button>
                    </span>
                  ))}
                </div>
              </div>
            )}
          </Field>
        )}

        <div className="grid gap-4 sm:grid-cols-4">
          <Field label="Starts">{(id) => <Input id={id} type="date" value={from} onChange={(e) => setFrom(e.target.value)} />}</Field>
          <Field label="Ends">{(id) => <Input id={id} type="date" value={to} onChange={(e) => setTo(e.target.value)} />}</Field>
          <Field label="Members only">
            {(id) => (
              <select id={id} value={tier} onChange={(e) => setTier(e.target.value)} className="h-11 w-full rounded-md border border-border bg-surface px-3 text-ink outline-none focus:border-ring">
                <option value="">Everyone</option>
                <option value="silver">Silver & above</option>
                <option value="gold">Gold & above</option>
                <option value="platinum">Platinum only</option>
              </select>
            )}
          </Field>
          <Field label="Combine with other offers">{(id) => <div className="flex h-11 items-center"><Switch id={id} checked={stackable} onCheckedChange={setStackable} aria-label="Stackable" /></div>}</Field>
        </div>
      </div>
    </Dialog>
  );
}
