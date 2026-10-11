"use client";
import Link from "next/link";
import { useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowLeft, BadgeCheck, CheckCircle2, Clock, Globe2, Loader2, PackageCheck, ScanBarcode, Search } from "lucide-react";
import { Badge, Button, Card, Input, Kbd, Money, cn, fadeUp, timeAgo, toast } from "@aisle/ui";
import { api, ApiError } from "@/lib/api";
import { PageHeader } from "./shell";
import { ProductEditor, editorFromDraft, editorToPayload, emptyEditor, validateEditor, type EditorValue } from "./product-editor";
import { Thumb } from "./thumb";

type Preview =
  | { status: "exists"; card: { id: string; name: string; imageUrl: string | null; price: number; mrp: number; stock: { available: number }; location: { shelfCode: string } | null; sku: string } }
  | { status: "pending"; request: { _id: string; submittedByName: string; createdAt: string; draft: { name: string } } }
  | { status: "found"; draft: Record<string, unknown>; confidence: number; fieldsFromSource: string[]; cached: boolean; attribution: string }
  | { status: "not_found"; gtin: string; message: string };

type Stage = { kind: "scan" } | { kind: "loading"; gtin: string } | { kind: "preview"; gtin: string; preview: Preview } | { kind: "edit"; gtin: string; source: "open_food_facts" | "manual"; confidence: number | null; fields: string[] } | { kind: "done"; gtin: string; name: string; published: boolean; sku?: string };

export function AddProduct({ canPublish }: { canPublish: boolean }) {
  const [code, setCode] = useState("");
  const [stage, setStage] = useState<Stage>({ kind: "scan" });
  const [value, setValue] = useState<EditorValue>(emptyEditor());
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const mode = canPublish ? "publish" : "request";

  async function lookup(e?: React.FormEvent) {
    e?.preventDefault();
    const gtin = code.replace(/\D/g, "");
    if (gtin.length < 8) return toast.error("Enter the full barcode — 8 to 14 digits");
    setStage({ kind: "loading", gtin });
    try {
      const preview = await api<Preview>(`/api/products/lookup?code=${gtin}`);
      if (preview.status === "found") {
        setValue(editorFromDraft(preview.draft));
        setStage({ kind: "edit", gtin, source: "open_food_facts", confidence: preview.confidence, fields: preview.fieldsFromSource });
      } else if (preview.status === "not_found") {
        setValue(emptyEditor());
        setStage({ kind: "preview", gtin, preview });
      } else setStage({ kind: "preview", gtin, preview });
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Lookup failed");
      setStage({ kind: "scan" });
    }
  }

  async function save() {
    if (stage.kind !== "edit") return;
    const errs = validateEditor(value, mode);
    setErrors(errs);
    if (Object.keys(errs).length) return toast.error("Fix the highlighted fields");
    setBusy(true);
    const payload = editorToPayload(value);
    try {
      if (canPublish) {
        const { product } = await api<{ product: { sku: string; name: string } }>("/api/products", {
          body: { ...payload, gtin: stage.gtin, fromSource: stage.source === "open_food_facts" ? { confidence: stage.confidence ?? 0.7, fieldsFromSource: stage.fields } : null },
        });
        setStage({ kind: "done", gtin: stage.gtin, name: product.name, published: true, sku: product.sku });
      } else {
        await api("/api/requests", {
          body: { gtin: stage.gtin, draft: payload, source: stage.source, confidence: stage.confidence, fieldsFromSource: stage.fields, note: value.note || undefined },
        });
        setStage({ kind: "done", gtin: stage.gtin, name: value.name, published: false });
      }
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not save");
    } finally {
      setBusy(false);
    }
  }

  function restart() {
    setCode("");
    setValue(emptyEditor());
    setErrors({});
    setStage({ kind: "scan" });
    setTimeout(() => inputRef.current?.focus(), 50);
  }

  return (
    <div>
      <PageHeader
        eyebrow="Catalogue"
        title="Add a product"
        description={
          canPublish
            ? "Scan or type the barcode. Name, photo, pack size and nutrition are fetched automatically — you confirm the price and it goes live."
            : "Scan or type the barcode. Details are fetched automatically. A manager verifies the request before it can be sold."
        }
        actions={canPublish ? <Badge tone="success"><BadgeCheck className="h-3 w-3" aria-hidden /> You publish directly</Badge> : <Badge tone="warning"><Clock className="h-3 w-3" aria-hidden /> Needs manager approval</Badge>}
      />

      {/* Barcode bar — always visible so the next item can be scanned straight away */}
      <Card className="p-4">
        <form onSubmit={lookup} className="flex flex-col gap-3 sm:flex-row">
          <label htmlFor="gtin" className="sr-only">Barcode</label>
          <Input
            ref={inputRef}
            id="gtin"
            autoFocus
            inputMode="numeric"
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/[^\d]/g, "").slice(0, 14))}
            placeholder="Scan the pack or type the 13-digit barcode"
            leading={<ScanBarcode className="h-5 w-5 text-primary" />}
            className="h-14 flex-1 font-mono text-xl tracking-widest"
          />
          <Button type="submit" size="lg" className="h-14 sm:w-48" loading={stage.kind === "loading"}>
            <Search className="h-4 w-4" aria-hidden /> Look up <Kbd className="border-primary-on/30 bg-primary-on/10 text-primary-on">Enter</Kbd>
          </Button>
        </form>
        <p className="mt-2 flex items-center gap-1.5 text-xs text-ink-faint">
          <Globe2 className="h-3.5 w-3.5" aria-hidden /> Looks up Open Food Facts, a free global barcode database (3M+ products), and caches the answer for 30 days.
          {" "}Try <button type="button" className="cursor-pointer font-mono text-primary hover:underline" onClick={() => setCode("8901262010016")}>8901262010016 (Amul Butter)</button>
        </p>
      </Card>

      <AnimatePresence mode="wait">
        {stage.kind === "loading" && (
          <motion.div key="loading" variants={fadeUp} initial="hidden" animate="show" exit="exit" className="mt-6 flex items-center gap-3 text-ink-muted">
            <Loader2 className="h-5 w-5 animate-spin text-primary" aria-hidden /> Searching the global product database for <span className="font-mono">{stage.gtin}</span>…
          </motion.div>
        )}

        {stage.kind === "preview" && stage.preview.status === "exists" && (
          <motion.div key="exists" variants={fadeUp} initial="hidden" animate="show" exit="exit" className="mt-6">
            <Card className="flex items-center gap-4 border-success/30 p-5">
              <Thumb src={stage.preview.card.imageUrl} alt={stage.preview.card.name} size={72} />
              <div className="flex-1">
                <Badge tone="success">Already in the catalogue</Badge>
                <p className="mt-2 font-display text-lg font-semibold">{stage.preview.card.name}</p>
                <p className="text-sm text-ink-muted">
                  <Money paise={stage.preview.card.price} className="font-mono" /> · {stage.preview.card.stock.available} in stock{stage.preview.card.location ? ` · shelf ${stage.preview.card.location.shelfCode}` : ""} · <span className="font-mono">{stage.preview.card.sku}</span>
                </p>
              </div>
              <Button variant="secondary" onClick={restart}>Scan another</Button>
            </Card>
          </motion.div>
        )}

        {stage.kind === "preview" && stage.preview.status === "pending" && (
          <motion.div key="pending" variants={fadeUp} initial="hidden" animate="show" exit="exit" className="mt-6">
            <Card className="flex items-center gap-4 border-warning/30 p-5">
              <Clock className="h-10 w-10 text-warning" aria-hidden />
              <div className="flex-1">
                <p className="font-display text-lg font-semibold">{stage.preview.request.draft.name}</p>
                <p className="text-sm text-ink-muted">Already requested by {stage.preview.request.submittedByName} {timeAgo(stage.preview.request.createdAt)} — waiting for a manager.</p>
              </div>
              {canPublish ? <Button asChild><Link href="/requests">Review it</Link></Button> : <Button variant="secondary" onClick={restart}>Scan another</Button>}
            </Card>
          </motion.div>
        )}

        {stage.kind === "preview" && stage.preview.status === "not_found" && (
          <motion.div key="nf" variants={fadeUp} initial="hidden" animate="show" exit="exit" className="mt-6">
            <Card className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center">
              <Search className="h-10 w-10 text-ink-faint" aria-hidden />
              <div className="flex-1">
                <p className="font-display text-lg font-semibold">Not found online</p>
                <p className="text-sm text-ink-muted">{stage.preview.message}</p>
              </div>
              <Button onClick={() => setStage({ kind: "edit", gtin: (stage.preview as { gtin: string }).gtin, source: "manual", confidence: null, fields: [] })}>Enter details by hand</Button>
            </Card>
          </motion.div>
        )}

        {stage.kind === "edit" && (
          <motion.div key="edit" variants={fadeUp} initial="hidden" animate="show" exit="exit" className="mt-6">
            <Card className="p-6">
              <ProductEditor
                value={value}
                onChange={setValue}
                mode={mode}
                errors={errors}
                gtin={stage.gtin}
                sourceBadge={stage.source === "open_food_facts" ? { label: "Fetched from Open Food Facts", confidence: stage.confidence } : null}
              />
              <div className="mt-6 flex flex-col-reverse gap-3 border-t border-border pt-5 sm:flex-row sm:justify-end">
                <Button variant="ghost" onClick={restart}><ArrowLeft className="h-4 w-4" aria-hidden /> Start over</Button>
                <Button size="lg" onClick={save} loading={busy}>
                  {canPublish ? <><PackageCheck className="h-4 w-4" aria-hidden /> Publish to catalogue</> : <><Clock className="h-4 w-4" aria-hidden /> Send to manager for verification</>}
                </Button>
              </div>
            </Card>
          </motion.div>
        )}

        {stage.kind === "done" && (
          <motion.div key="done" variants={fadeUp} initial="hidden" animate="show" exit="exit" className="mt-6">
            <Card className={cn("flex flex-col items-center p-10 text-center", stage.published ? "border-success/30" : "border-warning/30")}>
              <CheckCircle2 className={cn("h-14 w-14", stage.published ? "text-success" : "text-warning")} aria-hidden />
              <h2 className="mt-4 font-display text-2xl font-semibold">{stage.published ? "Live in the catalogue" : "Sent for verification"}</h2>
              <p className="mt-2 max-w-md text-ink-muted">
                {stage.published
                  ? `${stage.name} can be scanned at every till now${stage.sku ? ` (SKU ${stage.sku})` : ""}.`
                  : `${stage.name} is in the manager's "Verify new products" list. You'll see the decision under My requests.`}
              </p>
              <div className="mt-6 flex gap-3">
                <Button onClick={restart}><ScanBarcode className="h-4 w-4" aria-hidden /> Add another</Button>
                <Button variant="secondary" asChild><Link href={stage.published ? "/products" : "/requests"}>{stage.published ? "View catalogue" : "My requests"}</Link></Button>
              </div>
            </Card>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
