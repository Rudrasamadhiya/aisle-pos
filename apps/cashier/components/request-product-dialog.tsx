"use client";
import { useEffect, useState } from "react";
import { Clock, Globe2, Loader2, Package, Send, Sparkles } from "lucide-react";
import { Badge, Button, Dialog, Field, Input, Money, toast } from "@aisle/ui";
import { api, ApiError } from "@/lib/api";
import { Thumb } from "./thumb";

type Preview =
  | { status: "exists"; card: { name: string; price: number } }
  | { status: "pending"; request: { submittedByName: string; draft: { name: string } } }
  | { status: "found"; draft: Record<string, unknown> & { name: string; imageUrl?: string | null; brandName?: string | null }; confidence: number; fieldsFromSource: string[] }
  | { status: "not_found"; message: string };

/**
 * The till met a barcode the store does not sell. Instead of a dead end, the
 * cashier can send it to the manager's "Verify new products" queue in two
 * taps — details are fetched from the global barcode database.
 */
export function RequestProductDialog({ gtin, onClose }: { gtin: string | null; onClose: () => void }) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [name, setName] = useState("");
  const [mrp, setMrp] = useState("");
  const [note, setNote] = useState("Customer asked for it at the till");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!gtin) return;
    setPreview(null);
    setName("");
    setMrp("");
    setNote("Customer asked for it at the till");
    api<Preview>(`/api/product-lookup?code=${gtin}`)
      .then((p) => {
        setPreview(p);
        if (p.status === "found") setName(p.draft.name);
      })
      .catch((e) => {
        toast.error(e instanceof ApiError ? e.message : "Lookup failed");
        onClose();
      });
  }, [gtin, onClose]);

  async function send() {
    if (!gtin || name.trim().length < 2) return;
    setBusy(true);
    try {
      const found = preview?.status === "found" ? preview : null;
      const mrpPaise = mrp ? Math.round(Number(mrp) * 100) : null;
      await api("/api/product-requests", {
        body: {
          gtin,
          draft: { ...(found ? found.draft : {}), name: name.trim(), mrp: mrpPaise },
          source: found ? "open_food_facts" : "manual",
          confidence: found?.confidence ?? null,
          fieldsFromSource: found?.fieldsFromSource ?? [],
          note,
        },
      });
      toast.success("Sent to the manager to verify. Sell it after it is approved.");
      onClose();
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "Could not send the request");
    } finally {
      setBusy(false);
    }
  }

  const blocked = preview?.status === "exists" || preview?.status === "pending";

  return (
    <Dialog
      open={Boolean(gtin)}
      onOpenChange={(v) => !v && onClose()}
      title="Product not in the store"
      description={<span className="font-mono">{gtin}</span>}
      size="md"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Not now</Button>
          {!blocked && <Button onClick={send} loading={busy} disabled={!preview || name.trim().length < 2}><Send className="h-4 w-4" aria-hidden /> Ask manager to add it</Button>}
        </>
      }
    >
      {!preview && (
        <p className="flex items-center gap-2 py-6 text-ink-muted"><Loader2 className="h-5 w-5 animate-spin text-primary" aria-hidden /> Looking it up in the global barcode database…</p>
      )}
      {preview?.status === "exists" && <p className="py-4">This product was just added: {preview.card.name} at <Money paise={preview.card.price} />. Scan it again.</p>}
      {preview?.status === "pending" && (
        <p className="flex items-center gap-2 py-4 text-ink-muted"><Clock className="h-5 w-5 text-warning" aria-hidden /> {preview.request.submittedByName} already requested “{preview.request.draft.name}”. It is waiting for a manager.</p>
      )}
      {(preview?.status === "found" || preview?.status === "not_found") && (
        <div className="space-y-4">
          <div className="flex gap-4">
            {preview.status === "found" ? <Thumb src={preview.draft.imageUrl ?? null} alt={preview.draft.name} size={88} /> : <span className="grid h-[88px] w-[88px] place-items-center rounded-md bg-raised"><Package className="h-8 w-8 text-ink-faint" aria-hidden /></span>}
            <div className="flex-1 space-y-2">
              {preview.status === "found" ? (
                <Badge tone="info"><Sparkles className="h-3 w-3" aria-hidden /> Found online — details filled in</Badge>
              ) : (
                <Badge><Globe2 className="h-3 w-3" aria-hidden /> Not found online — type the name from the pack</Badge>
              )}
              <Field label="Product name" required>{(id) => <Input id={id} autoFocus value={name} onChange={(e) => setName(e.target.value)} />}</Field>
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-[140px_1fr]">
            <Field label="MRP on pack" hint="Optional">{(id, d) => <Input id={id} aria-describedby={d} inputMode="decimal" value={mrp} onChange={(e) => setMrp(e.target.value.replace(/[^\d.]/g, ""))} leading={<span className="font-mono">₹</span>} className="font-mono" />}</Field>
            <Field label="Note for the manager">{(id) => <Input id={id} value={note} onChange={(e) => setNote(e.target.value)} />}</Field>
          </div>
          <p className="text-xs text-ink-faint">The item cannot be sold until a manager verifies it and sets the price. Hand it back or set it aside.</p>
        </div>
      )}
    </Dialog>
  );
}
