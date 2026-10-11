"use client";
import { animate, useMotionValue, useReducedMotion, useTransform, motion } from "framer-motion";
import { ArrowDownRight, ArrowUpRight, Minus } from "lucide-react";
import { useEffect, useId, type ReactNode } from "react";
import { cn, rupees } from "../lib";
import { EASE_OUT } from "../motion";

/** Money in paise, rendered with tabular figures so columns align. */
export function Money({ paise, className, whole, strike }: { paise: number; className?: string; whole?: boolean; strike?: boolean }) {
  return <span className={cn("tabular", strike && "text-ink-faint line-through decoration-1", className)}>{rupees(paise, { whole })}</span>;
}

/**
 * Number that counts to its new value. Used for running bill totals and KPI
 * tiles, so a change is perceived as a change rather than a flicker.
 */
export function AnimatedNumber({ value, format = (n) => Math.round(n).toLocaleString("en-IN"), className, duration = 0.5 }: { value: number; format?: (n: number) => string; className?: string; duration?: number }) {
  const reduce = useReducedMotion();
  const mv = useMotionValue(value);
  const text = useTransform(mv, (v) => format(v));
  useEffect(() => {
    if (reduce) {
      mv.set(value);
      return;
    }
    const controls = animate(mv, value, { duration, ease: EASE_OUT });
    return () => controls.stop();
  }, [value, reduce, duration, mv]);
  return <motion.span className={cn("tabular", className)}>{text}</motion.span>;
}

/** Change vs a comparison period. Direction is shown by icon AND sign, never colour alone. */
export function Delta({ change, invert, className }: { change: number | null; invert?: boolean; className?: string }) {
  if (change === null || !Number.isFinite(change)) return <span className={cn("text-xs text-ink-faint", className)}>no comparison</span>;
  const flat = Math.abs(change) < 0.005;
  const good = invert ? change < 0 : change > 0;
  const Icon = flat ? Minus : change > 0 ? ArrowUpRight : ArrowDownRight;
  return (
    <span className={cn("inline-flex items-center gap-0.5 text-xs font-medium tabular", flat ? "text-ink-muted" : good ? "text-success" : "text-danger", className)}>
      <Icon className="h-3.5 w-3.5" aria-hidden />
      {change > 0 ? "+" : ""}
      {(change * 100).toFixed(1)}%
    </span>
  );
}

/** Tiny inline trend line. Pure SVG, no chart library, fits inside a KPI tile. */
export function Sparkline({ data, className, height = 36, strokeClass = "stroke-primary", fillClass = "fill-primary/10", label }: { data: number[]; className?: string; height?: number; strokeClass?: string; fillClass?: string; label?: string }) {
  const id = useId();
  if (data.length < 2) return <div style={{ height }} className={className} />;
  const w = 120;
  const min = Math.min(...data);
  const max = Math.max(...data);
  const span = max - min || 1;
  const pts = data.map((v, i) => [(i / (data.length - 1)) * w, height - 3 - ((v - min) / span) * (height - 6)] as const);
  const line = pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  const area = `${line} L${w},${height} L0,${height} Z`;
  const last = pts[pts.length - 1]!;
  return (
    <svg viewBox={`0 0 ${w} ${height}`} preserveAspectRatio="none" className={cn("w-full overflow-visible", className)} style={{ height }} role="img" aria-label={label ?? `Trend over ${data.length} points`}>
      <title id={id}>{label ?? "Trend"}</title>
      <path d={area} className={fillClass} />
      <path d={line} className={cn("fill-none", strokeClass)} strokeWidth={1.75} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
      <circle cx={last[0]} cy={last[1]} r={2.5} className={cn("fill-current", strokeClass.replace("stroke-", "text-"))} />
    </svg>
  );
}

/** Circular progress, e.g. loyalty tier progress. */
export function ProgressRing({ value, size = 56, stroke = 5, children, className, label }: { value: number; size?: number; stroke?: number; children?: ReactNode; className?: string; label: string }) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const v = Math.max(0, Math.min(1, value));
  return (
    <div className={cn("relative inline-grid place-items-center", className)} style={{ width: size, height: size }} role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(v * 100)}>
      <svg width={size} height={size} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} strokeWidth={stroke} className="fill-none stroke-border" />
        <motion.circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          strokeWidth={stroke}
          strokeLinecap="round"
          className="fill-none stroke-primary"
          strokeDasharray={c}
          initial={{ strokeDashoffset: c }}
          animate={{ strokeDashoffset: c * (1 - v) }}
          transition={{ duration: 0.9, ease: EASE_OUT }}
        />
      </svg>
      <div className="absolute inset-0 grid place-items-center">{children}</div>
    </div>
  );
}

/** KPI tile: label, big value, delta, optional sparkline. */
export function Stat({ label, value, delta, invertDelta, hint, icon, spark, className }: { label: string; value: ReactNode; delta?: number | null; invertDelta?: boolean; hint?: ReactNode; icon?: ReactNode; spark?: number[]; className?: string }) {
  return (
    <div className={cn("card group relative overflow-hidden p-5", spark && spark.length > 1 && "pb-12", className)}>
      <div className="flex items-center justify-between gap-3">
        <p className="text-[13px] font-medium text-ink-muted">{label}</p>
        {icon && <span className="text-ink-faint transition-colors duration-base group-hover:text-primary">{icon}</span>}
      </div>
      <div className="mt-2.5 font-display text-[28px] font-semibold leading-none tracking-tight text-ink">{value}</div>
      <div className="mt-2.5 flex items-center gap-2">
        {delta !== undefined && <Delta change={delta} invert={invertDelta} />}
        {hint && <span className="truncate text-xs text-ink-faint">{hint}</span>}
      </div>
      {spark && spark.length > 1 && (
        <div className="pointer-events-none absolute inset-x-0 bottom-0 opacity-70">
          <Sparkline data={spark} height={34} />
        </div>
      )}
    </div>
  );
}
