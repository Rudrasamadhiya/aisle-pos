"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import useSWR from "swr";
import { Archive, ChevronLeft, ChevronRight, IndianRupee, PackagePlus, Search, Sparkles } from "lucide-react";
import { Badge, Button, Card, Dialog, EmptyState, Field, Input, Skeleton, Sparkline, Tooltip, cn, formatDate, rupees, toast } from "@aisle/ui";
import { api, ApiError, swrFetcher } from "@/lib/api";
import { PageHeader } from "./shell";
import { Thumb } from "./thumb";

interface Row {
  _id: string;
  gtin: string | null;
  sku: string;
  name: string;
  mrp: number;
  gstSlab: string;
  imageUrl?: string;
  sellingPrice?: number;
  costPrice?: number;
  onHand: number;
  reorderLevel?: number;
  category?: string;
  brand?: string;
  enrichmentConfidence?: number;
}

export function Catalogue({ canEdit, canRequest }: { canEdit: boolean; canRequest: boolean }) {
  const [q, setQ] = useState("");
  const [debounced, setDebounced] = useState("");
  const [page, setPage] = useState(1);
  useEffect(() => {
    const t = setTimeout(() => { setDebounced(q.trim()); setPage(1); }, 250);
    return () => clearTimeout(t);
  }, [q]);
  const { data, mutate, isLoading } = useSWR<{ rows: Row[]; total: number; page: number; pages: number }>(`/api/products?page=${page}&pageSize=25${debounced ? `&q=${encodeURIComponent(debounced)}` : ""}`, swrFetcher, { keepPreviousData: true });
  const [pricing, setPricing] = useState<Row | null>(null);
  const [archiving, setArchiving] = useState<Row | null>(null);

  return (
    <div>
      <PageHeader
        eyebrow="Catalogue"
        title="Products"
        description={`${data?.total.toLocaleString("en-IN") ?? "…"} products. Prices include GST. Price changes are effective-dated — old bills keep the price they were charged.`}
        actions={canRequest ? <Button asChild><Link href="/products/new"><PackagePlus className="h-4 w-4" aria-hidden /> Add product</Link></Button> : null}
      />

      <div className="mb-4 flex items-center gap-3">
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name, barcode or SKU" leading={<Search className="h-4 w-4" />} className="max-w-md flex-1" />
      </div>

      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs uppercase tracking-wider text-ink-faint">
                <th className="px-5 py-3 font-medium">Product</th>
                <th className="px-3 py-3 font-medium">Category</th>
                <th className="px-3 py-3 text-right font-medium">Price</th>
                <th className="px-3 py-3 text-right font-medium">Margin</th>
                <th className="px-3 py-3 font-medium">GST</th>
                <th className="px-3 py-3 text-right font-medium">Stock</th>
                {canEdit && <th className="px-5 py-3" />}
              </tr>
            </thead>
            <tbody>
              {isLoading && !data && <tr><td colSpan={7} className="p-5"><Skeleton className="h-96" /></td></tr>}
              {data?.rows.length === 0 && <tr><td colSpan={7}><EmptyState icon={<Search className="h-6 w-6" />} title="No products match" description={canRequest ? "Not in the catalogue? Add it by barcode." : undefined} /></td></tr>}
              {data?.rows.map((r) => {
                const price = r.sellingPrice ?? r.mrp;
                const margin = r.costPrice && price ? ((price - r.costPrice) / price) * 100 : null;
                return (
                  <tr key={r._id} className="border-b border-border/60 last:border-0 hover:bg-raised/40">
                    <td className="px-5 py-2.5">
                      <div className="flex items-center gap-3">
                        <Thumb src={r.imageUrl} alt={r.name} size={40} />
                        <div className="min-w-0">
                          <p className="flex max-w-[380px] items-center gap-1.5 truncate">
                            {r.name}
                            {r.enrichmentConfidence !== undefined && (
                              <Tooltip content="Details auto-filled from Open Food Facts"><Sparkles className="h-3.5 w-3.5 shrink-0 text-info" aria-label="Auto-filled" /></Tooltip>
                            )}
                          </p>
                          <p className="font-mono text-xs text-ink-faint">{r.gtin ?? "—"} · {r.sku}</p>
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-ink-muted">{r.category}</td>
                    <td className="px-3 py-2.5 text-right font-mono">
                      {rupees(price)}
                      {price < r.mrp && <span className="block text-[11px] text-ink-faint line-through">{rupees(r.mrp)}</span>}
                    </td>
                    <td className={cn("px-3 py-2.5 text-right font-mono", margin !== null && margin < 10 ? "text-warning" : "text-ink-muted")}>{margin === null ? "—" : `${margin.toFixed(0)}%`}</td>
                    <td className="px-3 py-2.5"><Badge>{r.gstSlab.replace("GST_", "")}{r.gstSlab.startsWith("GST") ? "%" : ""}</Badge></td>
                    <td className={cn("px-3 py-2.5 text-right font-mono", r.onHand === 0 ? "text-danger" : r.reorderLevel && r.onHand <= r.reorderLevel ? "text-warning" : "")}>{r.onHand}</td>
                    {canEdit && (
                      <td className="px-5 py-2.5">
                        <div className="flex justify-end gap-1">
                          <Button size="sm" variant="ghost" onClick={() => setPricing(r)}><IndianRupee className="h-4 w-4" aria-hidden /> Price</Button>
                          <Tooltip content="Remove from sale (history is kept)">
                            <Button size="icon-sm" variant="ghost" onClick={() => setArchiving(r)} aria-label={`Delist ${r.name}`}><Archive className="h-4 w-4" /></Button>
                          </Tooltip>
                        </div>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {data && data.pages > 1 && (
          <div className="flex items-center justify-between border-t border-border px-5 py-3 text-sm text-ink-muted">
            <span>Page {data.page} of {data.pages}</span>
            <div className="flex gap-2">
              <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}><ChevronLeft className="h-4 w-4" aria-hidden /> Previous</Button>
              <Button size="sm" variant="secondary" disabled={page >= data.pages} onClick={() => setPage((p) => p + 1)}>Next <ChevronRight className="h-4 w-4" aria-hidden /></Button>
            </div>
          </div>
        )}
      </Card>

      <PriceDialog row={pricing} onClose={() => setPricing(null)} onDone={() => { setPricing(null); void mutate(); }} />
      <Dialog open={Boolean(archiving)} onOpenChange={(v) => !v && setArchiving(null)} title="Remove from sale?" description={archiving?.name} size="sm"
        footer={<><Button variant="ghost" onClick={() => setArchiving(null)}>Cancel</Button><Button variant="danger" onClick={async () => {
          if (!archiving) return;
          try { await api(`/api/products/${archiving._id}`, { method: "DELETE" }); toast.success("Removed from sale"); setArchiving(null); void mutate(); }
          catch (e) { toast.error(e instanceof ApiError ? e.message : "Failed"); }
        }}>Remove</Button></>}>
        <p className="text-sm text-ink-muted">It will no longer scan at the tills or show in the shopper app. Past bills and reports keep it, and its barcode can be re-used.</p>
      </Dialog>
    </div>
  );
}

function PriceDialog({ row, onClose, onDone }: { row: Row | null; onClose: () => void; onDone: () => void }) {
  const { data } = useSWR<{ detail: { priceHistory: Array<{ price: number; from: string; reason: string }> } }>(row ? `/api/products/${row._id}` : null, swrFetcher);
  const [price, setPrice] = useState("");
  const [cost, setCost] = useState("");
  const [reason, setReason] = useState<"revision" | "promotion" | "clearance" | "cost_change" | "correction">("revision");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (row) {
      setPrice(String((row.sellingPrice ?? row.mrp) / 100));
      setCost(row.costPrice ? String(row.costPrice / 100) : "");
      setReason("revision");
    }
  }, [row]);
  const p = Math.round(Number(price) * 100);
  const c = cost ? Math.round(Number(cost) * 100) : undefined;
  const overMrp = row && p > row.mrp;

  async function save() {
    if (!row) return;
    setBusy(true);
    try {
      await api(`/api/products/${row._id}`, { method: "PATCH", body: { price: { sellingPrice: p, ...(c ? { costPrice: c } : {}), reason } } });
      toast.success(`${row.name} is now ${rupees(p)} at every till and in the shopper app`);
      onDone();
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "Could not change the price");
    } finally {
      setBusy(false);
    }
  }

  const history = data?.detail.priceHistory ?? [];
  return (
    <Dialog open={Boolean(row)} onOpenChange={(v) => !v && onClose()} title="Change price" description={row?.name} size="md"
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button onClick={save} loading={busy} disabled={!p || Boolean(overMrp)}>Update price</Button></>}>
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={`Selling price (MRP ${row ? rupees(row.mrp) : ""})`} error={overMrp ? "Cannot exceed MRP" : null}>{(id, d) => <Input id={id} aria-describedby={d} autoFocus inputMode="decimal" value={price} invalid={Boolean(overMrp)} onChange={(e) => setPrice(e.target.value.replace(/[^\d.]/g, ""))} leading={<span className="font-mono">₹</span>} className="font-mono text-lg" />}</Field>
          <Field label="Cost price">{(id) => <Input id={id} inputMode="decimal" value={cost} onChange={(e) => setCost(e.target.value.replace(/[^\d.]/g, ""))} leading={<span className="font-mono">₹</span>} className="font-mono" />}</Field>
        </div>
        <Field label="Reason">
          {(id) => (
            <select id={id} value={reason} onChange={(e) => setReason(e.target.value as typeof reason)} className="h-11 w-full rounded-md border border-border bg-surface px-3 text-ink outline-none focus:border-ring">
              <option value="revision">Price revision</option>
              <option value="promotion">Promotional price</option>
              <option value="clearance">Clearance / near expiry</option>
              <option value="cost_change">Supplier cost changed</option>
              <option value="correction">Correction</option>
            </select>
          )}
        </Field>
        {history.length > 1 && (
          <div className="rounded-lg border border-border bg-raised p-3">
            <p className="mb-2 text-xs text-ink-faint">Price history (last 60 days)</p>
            <Sparkline data={history.map((h) => h.price)} height={40} label="Price history" />
            <ul className="mt-2 space-y-0.5 text-xs text-ink-muted">
              {history.slice(-4).reverse().map((h) => <li key={h.from} className="flex justify-between"><span>{formatDate(h.from, { day: "numeric", month: "short" })} · {h.reason}</span><span className="font-mono">{rupees(h.price)}</span></li>)}
            </ul>
          </div>
        )}
        <p className="text-xs text-ink-faint">The new price applies from the next scan. Shoppers with the item in their phone cart see the update live.</p>
      </div>
    </Dialog>
  );
}
