import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

/** Merge class names, letting later Tailwind utilities override earlier ones. */
export const cn = (...inputs: ClassValue[]) => twMerge(clsx(inputs));

const inr = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", currencyDisplay: "narrowSymbol", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const inrWhole = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", currencyDisplay: "narrowSymbol", maximumFractionDigits: 0 });

/** Paise -> "₹1,234.50". Display-only; all arithmetic stays in integer paise. */
export const rupees = (paise: number, opts: { whole?: boolean } = {}) =>
  (opts.whole || paise % 100 === 0 ? inrWhole : inr).format(paise / 100);

/** Lakh / crore compact form for KPI tiles. */
export function rupeesCompact(paise: number): string {
  const r = paise / 100;
  const a = Math.abs(r);
  const s = r < 0 ? "-" : "";
  if (a >= 1e7) return `${s}₹${(a / 1e7).toFixed(2)}Cr`;
  if (a >= 1e5) return `${s}₹${(a / 1e5).toFixed(2)}L`;
  if (a >= 1e3) return `${s}₹${(a / 1e3).toFixed(1)}K`;
  return `${s}₹${a.toFixed(0)}`;
}

export const pct = (v: number | null | undefined, digits = 0) =>
  v === null || v === undefined || !Number.isFinite(v) ? "—" : `${(v * 100).toFixed(digits)}%`;

const rtf = new Intl.RelativeTimeFormat("en-IN", { numeric: "auto" });
export function timeAgo(d: Date | string | number): string {
  const ms = new Date(d).getTime() - Date.now();
  const abs = Math.abs(ms);
  if (abs < 45_000) return "just now";
  if (abs < 3_600_000) return rtf.format(Math.round(ms / 60_000), "minute");
  if (abs < 86_400_000) return rtf.format(Math.round(ms / 3_600_000), "hour");
  if (abs < 30 * 86_400_000) return rtf.format(Math.round(ms / 86_400_000), "day");
  return new Date(d).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

export const formatDate = (d: Date | string, opts: Intl.DateTimeFormatOptions = { day: "numeric", month: "short" }) =>
  new Date(d).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", ...opts });

export const formatTime = (d: Date | string) =>
  new Date(d).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit" });
