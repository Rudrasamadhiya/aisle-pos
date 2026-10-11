"use client";
import useSWR from "swr";
import { Info, Leaf, Sparkles } from "lucide-react";
import { Badge, DietMark, Field, Input, NutriScore, cn } from "@aisle/ui";
import { swrFetcher } from "@/lib/api";
import { Thumb } from "./thumb";

export interface EditorValue {
  name: string;
  brandName: string;
  categoryId: string;
  imageUrl: string;
  netQuantity: string;
  netQuantityUnit: "g" | "ml" | "kg" | "litre" | "piece" | "";
  mrp: string; // rupees as typed
  sellingPrice: string;
  costPrice: string;
  gstSlab: "EXEMPT" | "GST_0" | "GST_5" | "GST_12" | "GST_18" | "GST_28" | "";
  hsnCode: string;
  dietaryMark: "veg" | "non_veg" | "vegan" | "egg" | "";
  ingredients: string;
  openingStock: string;
  note: string;
  nutrition: Record<string, number | string> | null;
  allergens: string[];
}

export const emptyEditor = (): EditorValue => ({
  name: "",
  brandName: "",
  categoryId: "",
  imageUrl: "",
  netQuantity: "",
  netQuantityUnit: "",
  mrp: "",
  sellingPrice: "",
  costPrice: "",
  gstSlab: "",
  hsnCode: "",
  dietaryMark: "",
  ingredients: "",
  openingStock: "",
  note: "",
  nutrition: null,
  allergens: [],
});

/** Fill the editor from a fetched / requested draft (prices in paise). */
export function editorFromDraft(d: Record<string, unknown> | null | undefined): EditorValue {
  const v = emptyEditor();
  if (!d) return v;
  const s = (k: string) => (d[k] === null || d[k] === undefined ? "" : String(d[k]));
  const rupee = (k: string) => (typeof d[k] === "number" ? String((d[k] as number) / 100) : "");
  return {
    ...v,
    name: s("name"),
    brandName: s("brandName"),
    categoryId: s("categoryId"),
    imageUrl: s("imageUrl"),
    netQuantity: s("netQuantity"),
    netQuantityUnit: (s("netQuantityUnit") as EditorValue["netQuantityUnit"]) || "",
    mrp: rupee("mrp"),
    sellingPrice: rupee("sellingPrice"),
    gstSlab: (s("gstSlab") as EditorValue["gstSlab"]) || "",
    hsnCode: s("hsnCode"),
    dietaryMark: (s("dietaryMark") as EditorValue["dietaryMark"]) || "",
    ingredients: s("ingredients"),
    nutrition: (d.nutrition as EditorValue["nutrition"]) ?? null,
    allergens: (d.allergens as string[]) ?? [],
  };
}

const toPaise = (r: string) => {
  const n = Number(r.replace(/[^\d.]/g, ""));
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : null;
};

export type EditorMode = "publish" | "request" | "review";

/** Validate for the given mode. Publishing needs the commercial fields; a request does not. */
export function validateEditor(v: EditorValue, mode: EditorMode): Record<string, string> {
  const e: Record<string, string> = {};
  if (v.name.trim().length < 2) e.name = "Enter the product name";
  const mrp = toPaise(v.mrp);
  const sp = toPaise(v.sellingPrice);
  if (mode !== "request") {
    if (!v.categoryId) e.categoryId = "Choose a category";
    if (!mrp) e.mrp = "Enter the MRP printed on the pack";
    if (!sp) e.sellingPrice = "Enter the selling price";
    if (!v.gstSlab) e.gstSlab = "Choose the GST rate";
    if (v.hsnCode && !/^\d{4,8}$/.test(v.hsnCode)) e.hsnCode = "HSN is 4 to 8 digits";
  }
  if (mrp && sp && sp > mrp) e.sellingPrice = "Selling price cannot be above MRP (Legal Metrology Act)";
  const cost = toPaise(v.costPrice);
  if (cost && sp && cost > sp) e.costPrice = "Cost is above the selling price — this would sell at a loss";
  return e;
}

/** Shape the editor into the API payload (paise, numbers, nulls). */
export function editorToPayload(v: EditorValue) {
  const num = (s: string) => (s.trim() ? Number(s) : undefined);
  return {
    name: v.name.trim(),
    brandName: v.brandName.trim() || null,
    categoryId: v.categoryId || null,
    imageUrl: v.imageUrl.trim() || null,
    netQuantity: num(v.netQuantity) ?? null,
    netQuantityUnit: v.netQuantityUnit || null,
    mrp: toPaise(v.mrp),
    sellingPrice: toPaise(v.sellingPrice),
    costPrice: toPaise(v.costPrice) ?? undefined,
    gstSlab: v.gstSlab || null,
    hsnCode: v.hsnCode.trim() || undefined,
    dietaryMark: v.dietaryMark || null,
    ingredients: v.ingredients.trim() || undefined,
    allergens: v.allergens,
    nutrition: v.nutrition,
    openingStock: num(v.openingStock),
    unitOfMeasure: "piece" as const,
  };
}

const GST_OPTIONS = [
  ["GST_0", "0% — fresh milk, curd, flour, rice"],
  ["GST_5", "5% — tea, spices, edible oil, paneer"],
  ["GST_12", "12% — butter, ghee, cheese, juices, namkeen"],
  ["GST_18", "18% — biscuits, chocolate, cereal, toiletries"],
  ["GST_28", "28% — aerated drinks"],
  ["EXEMPT", "Exempt"],
] as const;

const selectClass = "h-11 w-full rounded-md border border-border bg-surface px-3 text-base text-ink outline-none transition-colors focus:border-ring focus:ring-2 focus:ring-ring/25";

export function ProductEditor({
  value,
  onChange,
  mode,
  errors,
  gtin,
  sourceBadge,
}: {
  value: EditorValue;
  onChange: (v: EditorValue) => void;
  mode: EditorMode;
  errors: Record<string, string>;
  gtin?: string;
  sourceBadge?: { label: string; confidence?: number | null } | null;
}) {
  const { data: cats } = useSWR<{ categories: Array<{ _id: string; name: string; path: string }> }>("/api/categories", swrFetcher);
  const set = <K extends keyof EditorValue>(k: K, val: EditorValue[K]) => onChange({ ...value, [k]: val });
  const commercial = mode !== "request";
  const n = value.nutrition as Record<string, number> | null;

  const mrp = toPaise(value.mrp);
  const sp = toPaise(value.sellingPrice);
  const cost = toPaise(value.costPrice);
  const marginPct = sp && cost ? ((sp - cost) / sp) * 100 : null;

  return (
    <div className="grid gap-6 lg:grid-cols-[240px_1fr]">
      {/* Photo + fetched facts */}
      <div className="space-y-4">
        <div className="relative grid aspect-square place-items-center overflow-hidden rounded-xl border border-border bg-white">
          <Thumb src={value.imageUrl || null} alt={value.name || "Product photo"} size={220} className="!h-full !w-full" />
          {sourceBadge && (
            <span className="absolute left-2 top-2">
              <Badge tone="info"><Sparkles className="h-3 w-3" aria-hidden /> {sourceBadge.label}</Badge>
            </span>
          )}
        </div>
        {gtin && <p className="text-center font-mono text-sm tracking-wider text-ink-muted">{gtin}</p>}
        {sourceBadge?.confidence != null && (
          <div>
            <div className="flex justify-between text-xs text-ink-faint"><span>Data completeness</span><span className="font-mono">{Math.round(sourceBadge.confidence * 100)}%</span></div>
            <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-sunken"><div className="h-full rounded-full bg-primary" style={{ width: `${sourceBadge.confidence * 100}%` }} /></div>
          </div>
        )}
        {n && (
          <div className="rounded-xl border border-border bg-raised p-3 text-sm">
            <div className="mb-2 flex items-center justify-between">
              <span className="flex items-center gap-1.5 font-medium"><Leaf className="h-4 w-4 text-primary" aria-hidden /> Nutrition / 100 g</span>
              <NutriScore grade={n.nutriScore as unknown as "a"} />
            </div>
            <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
              {[
                ["Energy", n.energyKcal, "kcal"],
                ["Protein", n.proteinG, "g"],
                ["Carbs", n.carbohydrateG, "g"],
                ["Sugar", n.ofWhichSugarsG, "g"],
                ["Fat", n.fatG, "g"],
                ["Sodium", n.sodiumMg, "mg"],
              ].filter(([, v]) => v !== undefined && v !== null).map(([k, v, u]) => (
                <div key={String(k)} className="contents"><dt className="text-ink-faint">{k}</dt><dd className="text-right font-mono">{String(v)} {u}</dd></div>
              ))}
            </dl>
          </div>
        )}
      </div>

      {/* Fields */}
      <div className="space-y-5">
        <div className="grid gap-4 sm:grid-cols-[1fr_200px]">
          <Field label="Product name" required error={errors.name}>{(id, d) => <Input id={id} aria-describedby={d} value={value.name} invalid={Boolean(errors.name)} onChange={(e) => set("name", e.target.value)} placeholder="Amul Processed Cheese Slices 200 g" />}</Field>
          <Field label="Brand">{(id) => <Input id={id} value={value.brandName} onChange={(e) => set("brandName", e.target.value)} placeholder="Amul" />}</Field>
        </div>

        <div className="grid gap-4 sm:grid-cols-[1fr_120px_120px]">
          <Field label="Category" required={commercial} error={errors.categoryId} hint={commercial ? undefined : "Optional — the manager will confirm"}>
            {(id, d) => (
              <select id={id} aria-describedby={d} className={cn(selectClass, errors.categoryId && "border-danger")} value={value.categoryId} onChange={(e) => set("categoryId", e.target.value)}>
                <option value="">Choose…</option>
                {cats?.categories.map((c) => <option key={c._id} value={c._id}>{c.name}</option>)}
              </select>
            )}
          </Field>
          <Field label="Pack size">{(id) => <Input id={id} inputMode="decimal" value={value.netQuantity} onChange={(e) => set("netQuantity", e.target.value.replace(/[^\d.]/g, ""))} placeholder="200" />}</Field>
          <Field label="Unit">
            {(id) => (
              <select id={id} className={selectClass} value={value.netQuantityUnit} onChange={(e) => set("netQuantityUnit", e.target.value as EditorValue["netQuantityUnit"])}>
                <option value="">—</option>
                <option value="g">g</option>
                <option value="kg">kg</option>
                <option value="ml">ml</option>
                <option value="litre">L</option>
                <option value="piece">pcs</option>
              </select>
            )}
          </Field>
        </div>

        <fieldset className="rounded-xl border border-border p-4">
          <legend className="px-1 text-sm font-medium">Price {commercial ? "" : <span className="font-normal text-ink-faint">(optional — what you saw on the pack)</span>}</legend>
          <div className={cn("grid gap-4", commercial ? "sm:grid-cols-3" : "sm:grid-cols-2")}>
            <Field label="MRP (printed)" required={commercial} error={errors.mrp}>{(id, d) => <Input id={id} aria-describedby={d} inputMode="decimal" value={value.mrp} invalid={Boolean(errors.mrp)} onChange={(e) => set("mrp", e.target.value)} leading={<span className="font-mono">₹</span>} className="font-mono" />}</Field>
            <Field label="Selling price" required={commercial} error={errors.sellingPrice}>{(id, d) => <Input id={id} aria-describedby={d} inputMode="decimal" value={value.sellingPrice} invalid={Boolean(errors.sellingPrice)} onChange={(e) => set("sellingPrice", e.target.value)} leading={<span className="font-mono">₹</span>} className="font-mono" />}</Field>
            {commercial && (
              <Field label="Cost price" error={errors.costPrice} hint={marginPct !== null ? `Margin ${marginPct.toFixed(1)}%` : "Used for margin reports"}>
                {(id, d) => <Input id={id} aria-describedby={d} inputMode="decimal" value={value.costPrice} invalid={Boolean(errors.costPrice)} onChange={(e) => set("costPrice", e.target.value)} leading={<span className="font-mono">₹</span>} className="font-mono" />}
              </Field>
            )}
          </div>
          {mrp && sp && sp < mrp && <p className="mt-2 text-xs text-accent">Customers save {Math.round(((mrp - sp) / mrp) * 100)}% on MRP.</p>}
        </fieldset>

        {commercial && (
          <div className="grid gap-4 sm:grid-cols-[1fr_140px_140px]">
            <Field label="GST rate" required error={errors.gstSlab}>
              {(id, d) => (
                <select id={id} aria-describedby={d} className={cn(selectClass, errors.gstSlab && "border-danger")} value={value.gstSlab} onChange={(e) => set("gstSlab", e.target.value as EditorValue["gstSlab"])}>
                  <option value="">Choose…</option>
                  {GST_OPTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
              )}
            </Field>
            <Field label="HSN code" error={errors.hsnCode}>{(id, d) => <Input id={id} aria-describedby={d} inputMode="numeric" value={value.hsnCode} invalid={Boolean(errors.hsnCode)} onChange={(e) => set("hsnCode", e.target.value.replace(/\D/g, ""))} className="font-mono" />}</Field>
            <Field label="Opening stock" hint="Units on hand now">{(id, d) => <Input id={id} aria-describedby={d} inputMode="numeric" value={value.openingStock} onChange={(e) => set("openingStock", e.target.value.replace(/\D/g, ""))} className="font-mono" />}</Field>
          </div>
        )}

        <div className="grid gap-4 sm:grid-cols-[1fr_1fr]">
          <Field label="Veg / non-veg mark">
            {(id) => (
              <div id={id} role="radiogroup" className="flex flex-wrap gap-2">
                {([["veg", "Veg"], ["non_veg", "Non-veg"], ["vegan", "Vegan"], ["egg", "Egg"], ["", "Not food"]] as const).map(([v, l]) => (
                  <button key={l} type="button" role="radio" aria-checked={value.dietaryMark === v} onClick={() => set("dietaryMark", v)} className={cn("flex h-10 cursor-pointer items-center gap-2 rounded-md border px-3 text-sm", value.dietaryMark === v ? "border-primary bg-primary/10" : "border-border text-ink-muted")}>
                    {v && <DietMark mark={v} />} {l}
                  </button>
                ))}
              </div>
            )}
          </Field>
          <Field label="Photo URL" hint="Filled automatically from the barcode database">{(id, d) => <Input id={id} aria-describedby={d} value={value.imageUrl} onChange={(e) => set("imageUrl", e.target.value)} placeholder="https://…" />}</Field>
        </div>

        <Field label="Ingredients">
          {(id) => <textarea id={id} rows={3} value={value.ingredients} onChange={(e) => set("ingredients", e.target.value)} className="w-full rounded-md border border-border bg-surface px-3 py-2 text-sm text-ink outline-none focus:border-ring focus:ring-2 focus:ring-ring/25" />}
        </Field>

        {mode === "request" && (
          <Field label="Note for the manager" hint="e.g. Customer asked for it; supplier says ₹3 margin">
            {(id, d) => <Input id={id} aria-describedby={d} value={value.note} onChange={(e) => set("note", e.target.value)} />}
          </Field>
        )}

        {value.allergens.length > 0 && (
          <p className="flex flex-wrap items-center gap-2 text-xs text-ink-muted">
            <Info className="h-3.5 w-3.5" aria-hidden /> Allergens: {value.allergens.map((a) => <Badge key={a} tone="warning">{a}</Badge>)}
          </p>
        )}
      </div>
    </div>
  );
}
