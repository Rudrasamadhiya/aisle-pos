"use client";
import { useEffect, useState } from "react";
import useSWR from "swr";
import { CalendarClock, ClipboardCheck, PackageX, Search, Trash2 } from "lucide-react";
import { Badge, Button, Card, Dialog, EmptyState, Field, Input, Skeleton, Tabs, TabsList, TabsTrigger, cn, rupees, rupeesCompact, timeAgo, toast } from "@aisle/ui";
import { api, ApiError, swrFetcher } from "@/lib/api";
import { PageHeader } from "./shell";
import { Thumb } from "./thumb";

interface StockRow { _id: string; productId: string; name: string; sku: string; gtin: string | null; imageUrl?: string; categoryName?: string; onHand: number; available: number; reorderLevel: number; reorderQuantity: number; status: "out_of_stock" | "critical" | "low" | "healthy"; stockValue: number; lastSoldAt: string | null }
interface Batch { _id: string; productId: string; name: string; imageUrl?: string; batchNumber: string; expiryDate: string; daysToExpiry: number; quantityRemaining: number; valueAtRisk: number; urgency: string }

const STATUS = {
  out_of_stock: { tone: "danger", label: "Out of stock" },
  critical: { tone: "warning", label: "Critical" },
  low: { tone: "warning", label: "Low" },
  healthy: { tone: "success", label: "Healthy" },
} as const;

export function Inventory({ canAdjust }: { canAdjust: boolean }) {
  const [tab, setTab] = useState<"attention" | "all" | "expiry">("attention");
  const [q, setQ] = useState("");
  const [debounced, setDebounced] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setDebounced(q.trim()), 250);
    return () => clearTimeout(t);
  }, [q]);
  const { data, mutate, isLoading } = useSWR<{ rows: StockRow[]; expiring: Batch[] }>(`/api/inventory${debounced ? `?q=${encodeURIComponent(debounced)}` : ""}`, swrFetcher, { keepPreviousData: true });
  const [counting, setCounting] = useState<StockRow | null>(null);
  const [writeOff, setWriteOff] = useState<Batch | null>(null);

  const rows = data?.rows ?? [];
  const attention = rows.filter((r) => r.status !== "healthy");
  const shown = tab === "attention" ? attention : rows;
  const value = rows.reduce((s, r) => s + r.stockValue, 0);
  const atRisk = (data?.expiring ?? []).filter((b) => b.daysToExpiry <= 7).reduce((s, b) => s + b.valueAtRisk, 0);

  return (
    <div>
      <PageHeader eyebrow="Inventory" title="Stock & expiry" description="Every number here is backed by the stock ledger: counts and write-offs are recorded with who, when and why." />

      <div className="mb-6 grid gap-4 sm:grid-cols-4">
        <Card className="p-5"><p className="text-sm text-ink-muted">Stock value (at cost)</p><p className="mt-1 font-display text-2xl font-semibold">{rupeesCompact(value)}</p></Card>
        <Card className="p-5"><p className="text-sm text-ink-muted">Out of stock</p><p className="mt-1 font-display text-2xl font-semibold text-danger">{rows.filter((r) => r.status === "out_of_stock").length}</p></Card>
        <Card className="p-5"><p className="text-sm text-ink-muted">Low / critical</p><p className="mt-1 font-display text-2xl font-semibold text-warning">{rows.filter((r) => r.status === "low" || r.status === "critical").length}</p></Card>
        <Card className="p-5"><p className="text-sm text-ink-muted">Expiring in 7 days</p><p className="mt-1 font-display text-2xl font-semibold">{rupeesCompact(atRisk)}</p><p className="text-xs text-ink-faint">value at risk</p></Card>
      </div>

      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <Tabs value={tab} onValueChange={(v) => setTab(v as typeof tab)}>
          <TabsList>
            <TabsTrigger value="attention"><PackageX className="h-4 w-4" aria-hidden /> Needs restocking ({attention.length})</TabsTrigger>
            <TabsTrigger value="expiry"><CalendarClock className="h-4 w-4" aria-hidden /> Expiry ({data?.expiring.length ?? 0})</TabsTrigger>
            <TabsTrigger value="all">All products</TabsTrigger>
          </TabsList>
        </Tabs>
        {tab !== "expiry" && <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search stock" leading={<Search className="h-4 w-4" />} className="sm:w-72" />}
      </div>

      {isLoading && !data && <Skeleton className="h-96 rounded-xl" />}

      {tab !== "expiry" && data && (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[860px] text-sm">
              <thead>
                <tr className="border-b border-border text-left text-xs uppercase tracking-wider text-ink-faint">
                  <th className="px-5 py-3 font-medium">Product</th>
                  <th className="px-3 py-3 font-medium">Status</th>
                  <th className="px-3 py-3 text-right font-medium">Available</th>
                  <th className="px-3 py-3 text-right font-medium">Reorder at</th>
                  <th className="px-3 py-3 text-right font-medium">Suggested order</th>
                  <th className="px-3 py-3 text-right font-medium">Value</th>
                  <th className="px-3 py-3 font-medium">Last sold</th>
                  {canAdjust && <th className="px-5 py-3" />}
                </tr>
              </thead>
              <tbody>
                {shown.length === 0 && <tr><td colSpan={8}><EmptyState icon={<ClipboardCheck className="h-6 w-6" />} title={tab === "attention" ? "Everything is well stocked" : "No products match"} /></td></tr>}
                {shown.map((r) => (
                  <tr key={r._id} className="border-b border-border/60 last:border-0 hover:bg-raised/40">
                    <td className="px-5 py-2.5">
                      <div className="flex items-center gap-3">
                        <Thumb src={r.imageUrl} alt={r.name} size={36} />
                        <div className="min-w-0">
                          <p className="max-w-[320px] truncate">{r.name}</p>
                          <p className="text-xs text-ink-faint">{r.categoryName} · <span className="font-mono">{r.sku}</span></p>
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-2.5"><Badge tone={STATUS[r.status].tone} dot>{STATUS[r.status].label}</Badge></td>
                    <td className={cn("px-3 py-2.5 text-right font-mono", r.available === 0 && "text-danger")}>{r.available}</td>
                    <td className="px-3 py-2.5 text-right font-mono text-ink-muted">{r.reorderLevel}</td>
                    <td className="px-3 py-2.5 text-right font-mono">{r.status === "healthy" ? "—" : Math.max(r.reorderQuantity, r.reorderLevel * 2 - r.available)}</td>
                    <td className="px-3 py-2.5 text-right font-mono text-ink-muted">{rupees(r.stockValue, { whole: true })}</td>
                    <td className="px-3 py-2.5 text-xs text-ink-muted">{r.lastSoldAt ? timeAgo(r.lastSoldAt) : "Never"}</td>
                    {canAdjust && <td className="px-5 py-2.5 text-right"><Button size="sm" variant="ghost" onClick={() => setCounting(r)}><ClipboardCheck className="h-4 w-4" aria-hidden /> Count</Button></td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {tab === "expiry" && data && (
        <Card className="overflow-hidden">
          <ul className="divide-y divide-border/60">
            {data.expiring.length === 0 && <li><EmptyState title="No batches expiring in the next 30 days" /></li>}
            {data.expiring.map((b) => (
              <li key={b._id} className="flex items-center gap-4 px-5 py-3">
                <Thumb src={b.imageUrl} alt={b.name} size={40} />
                <div className="min-w-0 flex-1">
                  <p className="truncate">{b.name}</p>
                  <p className="text-xs text-ink-faint">Batch <span className="font-mono">{b.batchNumber}</span> · {b.quantityRemaining} units · {rupees(b.valueAtRisk, { whole: true })} at cost</p>
                </div>
                <Badge tone={b.daysToExpiry < 0 ? "danger" : b.daysToExpiry <= 3 ? "warning" : b.daysToExpiry <= 7 ? "info" : "neutral"}>
                  {b.daysToExpiry < 0 ? `Expired ${-b.daysToExpiry} day${b.daysToExpiry === -1 ? "" : "s"} ago` : b.daysToExpiry === 0 ? "Expires today" : `${b.daysToExpiry} days left`}
                </Badge>
                {canAdjust && b.daysToExpiry < 0 && <Button size="sm" variant="danger" onClick={() => setWriteOff(b)}><Trash2 className="h-4 w-4" aria-hidden /> Write off</Button>}
              </li>
            ))}
          </ul>
        </Card>
      )}

      <CountDialog row={counting} onClose={() => setCounting(null)} onDone={() => { setCounting(null); void mutate(); }} />
      <WriteOffDialog batch={writeOff} onClose={() => setWriteOff(null)} onDone={() => { setWriteOff(null); void mutate(); }} />
    </div>
  );
}

function CountDialog({ row, onClose, onDone }: { row: StockRow | null; onClose: () => void; onDone: () => void }) {
  const [counted, setCounted] = useState("");
  const [reason, setReason] = useState("Shelf count");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setCounted(row ? String(row.onHand) : "");
    setReason("Shelf count");
  }, [row]);
  const delta = row && counted !== "" ? Number(counted) - row.onHand : 0;
  async function save() {
    if (!row) return;
    setBusy(true);
    try {
      const r = await api<{ delta: number }>("/api/inventory/adjust", { body: { productId: row.productId, countedQuantity: Number(counted), reason } });
      toast.success(r.delta === 0 ? "Count matches the system" : `Stock corrected by ${r.delta > 0 ? "+" : ""}${r.delta}`);
      onDone();
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "Could not save the count");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog open={Boolean(row)} onOpenChange={(v) => !v && onClose()} title="Stock count" description={row?.name} size="sm"
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button onClick={save} loading={busy} disabled={counted === "" || reason.length < 3}>Save count</Button></>}>
      <div className="space-y-4">
        <p className="text-sm text-ink-muted">System says <span className="font-mono text-ink">{row?.onHand}</span>. Enter what is physically on the shelf and in the back room.</p>
        <Field label="Counted quantity">{(id) => <Input id={id} autoFocus inputMode="numeric" value={counted} onChange={(e) => setCounted(e.target.value.replace(/\D/g, ""))} className="font-mono text-lg" />}</Field>
        {delta !== 0 && <p className={cn("rounded-md p-2 text-sm", delta < 0 ? "bg-danger/10 text-danger" : "bg-success/10 text-success")}>{delta < 0 ? `${-delta} units missing (shrinkage)` : `${delta} extra units found`} — recorded in the stock ledger.</p>}
        <Field label="Reason">{(id) => <Input id={id} value={reason} onChange={(e) => setReason(e.target.value)} />}</Field>
      </div>
    </Dialog>
  );
}

function WriteOffDialog({ batch, onClose, onDone }: { batch: Batch | null; onClose: () => void; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  async function save() {
    if (!batch) return;
    setBusy(true);
    try {
      await api("/api/inventory/wastage", { body: { batchId: batch._id, quantity: batch.quantityRemaining, reason: "expired" } });
      toast.success(`Wrote off ${batch.quantityRemaining} units`);
      onDone();
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "Write-off failed");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog open={Boolean(batch)} onOpenChange={(v) => !v && onClose()} title="Write off expired stock?" description={batch ? `${batch.name} · batch ${batch.batchNumber}` : ""} size="sm"
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="danger" onClick={save} loading={busy}>Write off {batch?.quantityRemaining} units</Button></>}>
      <p className="text-sm text-ink-muted">Removes {batch?.quantityRemaining} units from stock and records a loss of <span className="font-mono text-ink">{batch ? rupees(batch.valueAtRisk) : ""}</span> at cost. Take the units off the shelf.</p>
    </Dialog>
  );
}
