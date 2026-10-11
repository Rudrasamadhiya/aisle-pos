"use client";
import Link from "next/link";
import { useState } from "react";
import useSWR from "swr";
import { AnimatePresence, motion } from "framer-motion";
import { BadgeCheck, CheckCircle2, Clock, PackagePlus, Sparkles, XCircle } from "lucide-react";
import { Badge, Button, Card, Dialog, EmptyState, Field, Input, Sheet, Skeleton, Tabs, TabsList, TabsTrigger, fadeUp, rupees, stagger, timeAgo, toast } from "@aisle/ui";
import { ROLE_LABELS, type StaffRole } from "@aisle/core/client";
import { api, ApiError, swrFetcher } from "@/lib/api";
import { PageHeader } from "./shell";
import { ProductEditor, editorFromDraft, editorToPayload, validateEditor, type EditorValue } from "./product-editor";
import { Thumb } from "./thumb";

interface RequestRow {
  _id: string;
  gtin: string;
  status: "pending" | "approved" | "rejected";
  submittedByName: string;
  submittedByRole: StaffRole;
  source: "open_food_facts" | "manual";
  draft: Record<string, unknown> & { name: string; imageUrl?: string | null; mrp?: number | null; brandName?: string | null };
  enrichmentConfidence: number | null;
  note?: string | null;
  reviewedByName?: string | null;
  reviewedAt?: string | null;
  reviewNote?: string | null;
  productId?: string | null;
  createdAt: string;
}

export function RequestsQueue({ canReview }: { canReview: boolean }) {
  const [tab, setTab] = useState<"pending" | "approved" | "rejected" | "all">("pending");
  const key = `/api/requests${tab === "all" ? "" : `?status=${tab}`}`;
  const { data, mutate, isLoading } = useSWR<{ requests: RequestRow[] }>(key, swrFetcher, { refreshInterval: 15_000 });
  const { data: pendingData } = useSWR<{ requests: RequestRow[] }>("/api/requests?status=pending", swrFetcher, { refreshInterval: 15_000 });
  const [open, setOpen] = useState<RequestRow | null>(null);
  const [value, setValue] = useState<EditorValue | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");

  function review(r: RequestRow) {
    setOpen(r);
    setValue({ ...editorFromDraft(r.draft), openingStock: "", note: "" });
    setErrors({});
  }

  async function approve() {
    if (!open || !value) return;
    const errs = validateEditor(value, "review");
    setErrors(errs);
    if (Object.keys(errs).length) return toast.error("Fill in the highlighted fields to publish");
    setBusy(true);
    try {
      const p = editorToPayload(value);
      const res = await api<{ product: { sku: string; name: string } }>(`/api/requests/${open._id}/approve`, { body: { ...p, brandName: p.brandName ?? undefined } });
      toast.success(`${res.product.name} is live (SKU ${res.product.sku}). ${open.submittedByName} will see it approved.`);
      setOpen(null);
      void mutate();
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "Approval failed");
    } finally {
      setBusy(false);
    }
  }

  async function reject() {
    if (!open) return;
    setBusy(true);
    try {
      await api(`/api/requests/${open._id}/reject`, { body: { reason } });
      toast.success("Request rejected. The requester can see your reason.");
      setRejecting(false);
      setOpen(null);
      setReason("");
      void mutate();
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "Rejection failed");
    } finally {
      setBusy(false);
    }
  }

  const rows = data?.requests ?? [];
  const pendingCount = pendingData?.requests.length ?? 0;

  return (
    <div>
      <PageHeader
        eyebrow="Catalogue"
        title={canReview ? "Verify new products" : "My product requests"}
        description={
          canReview
            ? "Products added by cashiers and stock clerks wait here. Check the details, set the price and approve — nothing reaches a till until you do."
            : "Products you asked to add. A manager checks each one before it can be sold."
        }
        actions={<Button asChild><Link href="/products/new"><PackagePlus className="h-4 w-4" aria-hidden /> Add product</Link></Button>}
      />

      <Tabs value={tab} onValueChange={(v) => setTab(v as typeof tab)} className="mb-5">
        <TabsList>
          <TabsTrigger value="pending">
            Waiting {pendingCount > 0 && <span className="ml-1 grid h-5 min-w-5 place-items-center rounded-full bg-accent px-1 text-[11px] font-bold text-black">{pendingCount}</span>}
          </TabsTrigger>
          <TabsTrigger value="approved">Approved</TabsTrigger>
          <TabsTrigger value="rejected">Rejected</TabsTrigger>
          <TabsTrigger value="all">All</TabsTrigger>
        </TabsList>
      </Tabs>

      {isLoading && <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-44 rounded-xl" />)}</div>}
      {!isLoading && rows.length === 0 && (
        <Card>
          <EmptyState
            icon={<BadgeCheck className="h-6 w-6" />}
            title={tab === "pending" ? (canReview ? "Nothing to verify" : "No requests waiting") : "Nothing here yet"}
            description={tab === "pending" ? "When a cashier scans a product the store does not sell yet, it appears here." : undefined}
          />
        </Card>
      )}

      <motion.ul variants={stagger(0.04)} initial="hidden" animate="show" className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        <AnimatePresence>
          {rows.map((r) => (
            <motion.li key={r._id} variants={fadeUp} exit={{ opacity: 0, scale: 0.97 }} layout>
              <Card className="flex h-full flex-col p-4">
                <div className="flex gap-4">
                  <Thumb src={r.draft.imageUrl ?? null} alt={r.draft.name} size={76} />
                  <div className="min-w-0 flex-1">
                    <p className="line-clamp-2 font-medium leading-snug">{r.draft.name}</p>
                    <p className="mt-1 font-mono text-xs text-ink-faint">{r.gtin}</p>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {r.status === "pending" && <Badge tone="warning"><Clock className="h-3 w-3" aria-hidden /> Waiting</Badge>}
                      {r.status === "approved" && <Badge tone="success"><CheckCircle2 className="h-3 w-3" aria-hidden /> Approved</Badge>}
                      {r.status === "rejected" && <Badge tone="danger"><XCircle className="h-3 w-3" aria-hidden /> Rejected</Badge>}
                      {r.source === "open_food_facts" && <Badge tone="info"><Sparkles className="h-3 w-3" aria-hidden /> Auto-filled</Badge>}
                    </div>
                  </div>
                </div>
                <div className="mt-4 flex-1 space-y-1 text-xs text-ink-muted">
                  <p>Requested by <span className="text-ink">{r.submittedByName}</span> ({ROLE_LABELS[r.submittedByRole]}) · {timeAgo(r.createdAt)}</p>
                  {r.draft.mrp ? <p>MRP on pack: <span className="font-mono text-ink">{rupees(r.draft.mrp)}</span></p> : null}
                  {r.note && <p className="rounded-md bg-raised px-2 py-1.5 italic">“{r.note}”</p>}
                  {r.status !== "pending" && r.reviewedByName && (
                    <p className={r.status === "rejected" ? "text-danger" : "text-success"}>
                      {r.status === "approved" ? "Approved" : "Rejected"} by {r.reviewedByName} {r.reviewedAt ? timeAgo(r.reviewedAt) : ""}{r.reviewNote ? ` — ${r.reviewNote}` : ""}
                    </p>
                  )}
                </div>
                {canReview && r.status === "pending" && (
                  <Button className="mt-4 w-full" onClick={() => review(r)}>
                    <BadgeCheck className="h-4 w-4" aria-hidden /> Review & verify
                  </Button>
                )}
              </Card>
            </motion.li>
          ))}
        </AnimatePresence>
      </motion.ul>

      <Sheet
        open={Boolean(open)}
        onOpenChange={(v) => !v && setOpen(null)}
        title="Verify product"
        description={open ? `Requested by ${open.submittedByName} ${timeAgo(open.createdAt)}${open.note ? ` · “${open.note}”` : ""}` : ""}
        footer={
          <>
            <Button variant="danger" onClick={() => setRejecting(true)} disabled={busy}><XCircle className="h-4 w-4" aria-hidden /> Reject</Button>
            <Button onClick={approve} loading={busy}><CheckCircle2 className="h-4 w-4" aria-hidden /> Approve & publish</Button>
          </>
        }
      >
        {open && value && (
          <ProductEditor
            value={value}
            onChange={setValue}
            mode="review"
            errors={errors}
            gtin={open.gtin}
            sourceBadge={open.source === "open_food_facts" ? { label: "Fetched from Open Food Facts", confidence: open.enrichmentConfidence } : null}
          />
        )}
      </Sheet>

      <Dialog
        open={rejecting}
        onOpenChange={setRejecting}
        title="Reject this request?"
        description="The person who asked will see your reason."
        size="sm"
        footer={<><Button variant="ghost" onClick={() => setRejecting(false)}>Cancel</Button><Button variant="danger" onClick={reject} loading={busy} disabled={reason.trim().length < 3}>Reject</Button></>}
      >
        <Field label="Reason" required hint="e.g. We don't stock this brand; wrong barcode; duplicate of an existing item">
          {(id, d) => <Input id={id} aria-describedby={d} autoFocus value={reason} onChange={(e) => setReason(e.target.value)} />}
        </Field>
      </Dialog>
    </div>
  );
}
