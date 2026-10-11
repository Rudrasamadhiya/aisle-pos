"use client";
/**
 * Chart components.
 *
 * Rules applied (dataviz method): one y-axis per chart; categorical colours in
 * fixed order from the validated palette; recessive grid; 2px lines; rounded
 * bar ends; hover tooltip on every chart; a legend whenever there are two or
 * more series, plus direct labels; text in ink tokens, never series colour.
 */
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  type TooltipProps,
} from "recharts";
import { rupees, rupeesCompact } from "@aisle/ui";
import { usePalette } from "@/lib/tokens";

const axisProps = (ink: string) => ({ stroke: "transparent", tick: { fill: ink, fontSize: 11, fontFamily: "var(--font-mono)" }, tickLine: false });

function ChartTooltip({ active, payload, label, format = (v: number) => rupees(v), labelFormat }: TooltipProps<number, string> & { format?: (v: number) => string; labelFormat?: (l: string) => string }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-lg border border-border bg-raised/95 px-3 py-2 text-xs shadow-lift backdrop-blur">
      <p className="mb-1 font-medium text-ink">{labelFormat ? labelFormat(String(label)) : label}</p>
      {payload.map((p) => (
        <p key={String(p.dataKey)} className="flex items-center gap-2 text-ink-muted">
          <span className="h-2 w-2 rounded-full" style={{ background: p.color }} aria-hidden />
          <span>{p.name}</span>
          <span className="ml-auto pl-4 font-mono text-ink">{p.value === null || p.value === undefined ? "—" : format(Number(p.value))}</span>
        </p>
      ))}
    </div>
  );
}

const dayLabel = (d: string) => new Date(`${d}T00:00:00+05:30`).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
const dayLabelLong = (d: string) => new Date(`${d}T00:00:00+05:30`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" });

/** Net sales per day — the headline trend. Single series: no legend, the title names it. */
export function SalesTrendChart({ data }: { data: Array<{ date: string; netSales: number; bills: number }> }) {
  const c = usePalette();
  return (
    <ResponsiveContainer width="100%" height={260}>
      <AreaChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 4 }}>
        <defs>
          <linearGradient id="trendFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={c["data-1"]} stopOpacity={0.28} />
            <stop offset="100%" stopColor={c["data-1"]} stopOpacity={0} />
          </linearGradient>
        </defs>
        <CartesianGrid vertical={false} stroke={c.border} strokeDasharray="0" />
        <XAxis dataKey="date" {...axisProps(c["ink-faint"])} tickFormatter={dayLabel} minTickGap={28} />
        <YAxis {...axisProps(c["ink-faint"])} tickFormatter={(v) => rupeesCompact(v)} width={56} />
        <Tooltip content={<ChartTooltip labelFormat={dayLabelLong} />} cursor={{ stroke: c["ink-faint"], strokeDasharray: "3 3" }} />
        <Area type="monotone" dataKey="netSales" name="Net sales" stroke={c["data-1"]} strokeWidth={2} fill="url(#trendFill)" dot={false} activeDot={{ r: 4, stroke: c.surface, strokeWidth: 2 }} />
      </AreaChart>
    </ResponsiveContainer>
  );
}

/** Today by hour (bars) against a typical same weekday (line). Both are rupees: one axis. */
export function HourlyChart({ data }: { data: Array<{ label: string; today: number; typical: number }> }) {
  const c = usePalette();
  return (
    <ResponsiveContainer width="100%" height={220}>
      <ComposedChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 4 }} barCategoryGap="28%">
        <CartesianGrid vertical={false} stroke={c.border} />
        <XAxis dataKey="label" {...axisProps(c["ink-faint"])} interval={1} />
        <YAxis {...axisProps(c["ink-faint"])} tickFormatter={(v) => rupeesCompact(v)} width={52} />
        <Tooltip content={<ChartTooltip />} cursor={{ fill: c.raised }} />
        <Bar dataKey="today" name="Today" fill={c["data-1"]} radius={[4, 4, 0, 0]} />
        <Line type="monotone" dataKey="typical" name="Typical (same weekday)" stroke={c["data-2"]} strokeWidth={2} strokeDasharray="5 4" dot={false} />
      </ComposedChart>
    </ResponsiveContainer>
  );
}

/** Checkout seconds with vs without the QR handoff — the feature's proof. */
export function QrImpactChart({ data }: { data: Array<{ date: string; withQr: number | null; withoutQr: number | null }> }) {
  const c = usePalette();
  const last = [...data].reverse().find((d) => d.withQr !== null && d.withoutQr !== null);
  return (
    <ResponsiveContainer width="100%" height={220}>
      <LineChart data={data} margin={{ top: 16, right: 72, bottom: 0, left: 4 }}>
        <CartesianGrid vertical={false} stroke={c.border} />
        <XAxis dataKey="date" {...axisProps(c["ink-faint"])} tickFormatter={dayLabel} minTickGap={28} />
        <YAxis {...axisProps(c["ink-faint"])} tickFormatter={(v) => `${v}s`} width={40} />
        <Tooltip content={<ChartTooltip format={(v) => `${v}s`} labelFormat={dayLabelLong} />} cursor={{ stroke: c["ink-faint"], strokeDasharray: "3 3" }} />
        <Line type="monotone" dataKey="withoutQr" name="Scanned at till" stroke={c["data-3"]} strokeWidth={2} dot={false} connectNulls
          label={(p: { index: number; x: number; y: number }) => (p.index === data.length - 1 && last ? <text x={p.x + 8} y={p.y + 4} fill={c["ink-muted"]} fontSize={11}>Scanned</text> : <g />)} />
        <Line type="monotone" dataKey="withQr" name="QR express" stroke={c["data-1"]} strokeWidth={2} dot={false} connectNulls
          label={(p: { index: number; x: number; y: number }) => (p.index === data.length - 1 && last ? <text x={p.x + 8} y={p.y + 4} fill={c["ink-muted"]} fontSize={11}>QR express</text> : <g />)} />
      </LineChart>
    </ResponsiveContainer>
  );
}

/**
 * Departments by revenue — horizontal bars sorted descending, value labelled
 * on each bar. Bars, not a pie: eight departments is past where slices read.
 */
export function CategoryBars({ data }: { data: Array<{ department: string; revenue: number; share: number }> }) {
  const c = usePalette();
  const rows = data.slice(0, 8);
  return (
    <ResponsiveContainer width="100%" height={Math.max(160, rows.length * 34)}>
      <BarChart data={rows} layout="vertical" margin={{ top: 0, right: 64, bottom: 0, left: 0 }} barCategoryGap="22%">
        <XAxis type="number" hide />
        <YAxis type="category" dataKey="department" width={118} stroke="transparent" tickLine={false} tick={{ fill: c["ink-muted"], fontSize: 12 }} />
        <Tooltip content={<ChartTooltip />} cursor={{ fill: c.raised }} />
        <Bar dataKey="revenue" name="Revenue" radius={[0, 4, 4, 0]} fill={c["data-1"]}
          label={{ position: "right", fill: c["ink-muted"], fontSize: 11, fontFamily: "var(--font-mono)", formatter: (v: number) => rupeesCompact(v) }} />
      </BarChart>
    </ResponsiveContainer>
  );
}

const METHOD_LABEL: Record<string, string> = { upi: "UPI", cash: "Cash", card: "Card", loyalty_points: "Points", wallet: "Wallet", store_credit: "Store credit" };
const METHOD_ORDER = ["upi", "cash", "card", "loyalty_points", "wallet", "store_credit"];

/** Payment mix as one 100% bar with a legend that carries the numbers. */
export function PaymentMix({ data }: { data: Array<{ method: string; amount: number; count: number }> }) {
  const c = usePalette();
  // Colour follows the method, never its rank: UPI is always slot 1, cash slot 2...
  const colorFor = (m: string) => c[`data-${Math.min(6, METHOD_ORDER.indexOf(m) + 1 || 6)}` as "data-1"];
  const total = data.reduce((s, d) => s + d.amount, 0) || 1;
  const sorted = [...data].sort((a, b) => METHOD_ORDER.indexOf(a.method) - METHOD_ORDER.indexOf(b.method));
  return (
    <div>
      <div className="flex h-3 w-full gap-[2px] overflow-hidden rounded-full" role="img" aria-label={sorted.map((d) => `${METHOD_LABEL[d.method] ?? d.method} ${Math.round((d.amount / total) * 100)}%`).join(", ")}>
        {sorted.map((d) => (
          <div key={d.method} style={{ width: `${(d.amount / total) * 100}%`, background: colorFor(d.method) }} title={`${METHOD_LABEL[d.method]}: ${rupees(d.amount)}`} />
        ))}
      </div>
      <ul className="mt-4 space-y-2.5">
        {sorted.map((d) => (
          <li key={d.method} className="flex items-center gap-3 text-sm">
            <span className="h-2.5 w-2.5 rounded-sm" style={{ background: colorFor(d.method) }} aria-hidden />
            <span className="text-ink-muted">{METHOD_LABEL[d.method] ?? d.method}</span>
            <span className="ml-auto font-mono text-ink">{Math.round((d.amount / total) * 100)}%</span>
            <span className="w-20 text-right font-mono text-xs text-ink-faint">{rupeesCompact(d.amount)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export { Cell };
