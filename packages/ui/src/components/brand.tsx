"use client";
import { cn } from "../lib";

/**
 * The Aisle mark: two shelf uprights with a path running between them —
 * literally an aisle seen from above. Pure SVG, inherits currentColor.
 */
export function LogoMark({ className, title = "Aisle" }: { className?: string; title?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={cn("h-7 w-7", className)} role="img" aria-label={title}>
      <defs>
        <linearGradient id="aisle-g" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#6EE7B7" />
          <stop offset="1" stopColor="#059669" />
        </linearGradient>
      </defs>
      <rect x="1" y="1" width="30" height="30" rx="9" fill="url(#aisle-g)" />
      <rect x="7" y="7" width="5" height="18" rx="2" fill="#022C22" opacity="0.88" />
      <rect x="20" y="7" width="5" height="18" rx="2" fill="#022C22" opacity="0.88" />
      <path d="M16 25 V12 M16 12 l-2.6 2.6 M16 12 l2.6 2.6" stroke="#ECFDF5" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none" />
    </svg>
  );
}

export function Logo({ className, label, sub }: { className?: string; label?: string; sub?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2.5", className)}>
      <LogoMark />
      <span className="flex flex-col leading-none">
        <span className="font-display text-[17px] font-semibold tracking-tight text-ink">{label ?? "Aisle"}</span>
        {sub && <span className="mt-1 text-[10px] font-medium uppercase tracking-[0.14em] text-ink-faint">{sub}</span>}
      </span>
    </span>
  );
}

/**
 * The Indian FSSAI vegetarian / non-vegetarian symbol: a dot inside a square,
 * green for veg, brown for non-veg. Instantly recognised by Indian shoppers,
 * and labelled for screen readers since colour alone carries the meaning.
 */
export function DietMark({ mark, className }: { mark: "veg" | "non_veg" | "vegan" | "egg" | null | undefined; className?: string }) {
  if (!mark) return null;
  const veg = mark === "veg" || mark === "vegan";
  const color = veg ? "#16A34A" : mark === "egg" ? "#CA8A04" : "#92400E";
  const label = mark === "vegan" ? "Vegan" : veg ? "Vegetarian" : mark === "egg" ? "Contains egg" : "Non-vegetarian";
  return (
    <span className={cn("inline-grid h-4 w-4 shrink-0 place-items-center rounded-[3px] border-[1.5px] bg-white", className)} style={{ borderColor: color }} role="img" aria-label={label} title={label}>
      {veg ? (
        <span className="h-2 w-2 rounded-full" style={{ background: color }} />
      ) : (
        <span className="h-0 w-0 border-x-[4px] border-b-[7px] border-x-transparent" style={{ borderBottomColor: color }} />
      )}
    </span>
  );
}

const NUTRI: Record<string, string> = { a: "#038141", b: "#85BB2F", c: "#FECB02", d: "#EE8100", e: "#E63E11" };

/** Nutri-Score A–E strip with the active grade enlarged. */
export function NutriScore({ grade, className }: { grade?: "a" | "b" | "c" | "d" | "e" | null; className?: string }) {
  if (!grade) return null;
  return (
    <span className={cn("inline-flex items-center rounded-md bg-white p-0.5 shadow-sm ring-1 ring-black/5", className)} role="img" aria-label={`Nutri-Score ${grade.toUpperCase()}`}>
      {(["a", "b", "c", "d", "e"] as const).map((g) => (
        <span
          key={g}
          className={cn("grid place-items-center font-bold uppercase text-white transition-all", g === grade ? "h-6 w-6 rounded-md text-xs ring-2 ring-white" : "h-4 w-4 text-[9px] opacity-85 first:rounded-l last:rounded-r")}
          style={{ background: NUTRI[g] }}
        >
          {g}
        </span>
      ))}
    </span>
  );
}
