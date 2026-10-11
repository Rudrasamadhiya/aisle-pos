"use client";
import { useEffect, useState } from "react";
import { Clock3, Layers, LogOut, ReceiptText, Wifi, WifiOff } from "lucide-react";
import { Badge, Button, Kbd, Logo, Tooltip, formatTime, rupees } from "@aisle/ui";
import type { MeResponse } from "@/lib/types";

function useClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 15_000);
    return () => clearInterval(t);
  }, []);
  return now;
}

function shiftDuration(openedAt: string) {
  const mins = Math.max(0, Math.floor((Date.now() - new Date(openedAt).getTime()) / 60_000));
  return `${Math.floor(mins / 60)}h ${String(mins % 60).padStart(2, "0")}m`;
}

export function TopBar({
  me,
  live,
  heldCount,
  onHeld,
  onRecent,
  onShift,
  onLogout,
}: {
  me: MeResponse | undefined;
  live: "connecting" | "live" | "offline";
  heldCount: number;
  onHeld: () => void;
  onRecent: () => void;
  onShift: () => void;
  onLogout: () => void;
}) {
  const now = useClock();
  const shift = me?.shift?.shift;
  return (
    <header className="flex h-14 shrink-0 items-center gap-4 border-b border-border bg-surface/80 px-4 backdrop-blur">
      <Logo label="Aisle Till" />
      <div className="h-6 w-px bg-border" aria-hidden />
      <div className="flex min-w-0 items-center gap-3 text-sm">
        <span className="font-mono font-semibold text-ink">{me?.register?.code ?? "—"}</span>
        <span className="hidden truncate text-ink-muted md:inline">{me?.store.name}</span>
      </div>

      <div className="ml-auto flex items-center gap-2">
        <Tooltip content={live === "live" ? "Live price and stock updates connected" : live === "connecting" ? "Connecting to live updates…" : "Live updates offline — sales still work"}>
          <span>
            <Badge tone={live === "live" ? "success" : live === "connecting" ? "neutral" : "warning"}>
              {live === "offline" ? <WifiOff className="h-3 w-3" aria-hidden /> : <Wifi className="h-3 w-3" aria-hidden />}
              {live === "live" ? "Live" : live === "connecting" ? "Connecting" : "Offline"}
            </Badge>
          </span>
        </Tooltip>

        <Button variant="ghost" size="sm" onClick={onHeld} aria-label={`Parked bills (${heldCount})`}>
          <Layers className="h-4 w-4" aria-hidden />
          <span className="hidden lg:inline">Parked</span>
          {heldCount > 0 && <span className="grid h-5 min-w-5 place-items-center rounded-full bg-accent px-1 text-[11px] font-bold text-black">{heldCount}</span>}
          <Kbd className="hidden xl:inline-flex">F7</Kbd>
        </Button>
        <Button variant="ghost" size="sm" onClick={onRecent}>
          <ReceiptText className="h-4 w-4" aria-hidden />
          <span className="hidden lg:inline">Bills</span>
          <Kbd className="hidden xl:inline-flex">F9</Kbd>
        </Button>

        <button
          type="button"
          onClick={onShift}
          className="flex h-9 cursor-pointer items-center gap-3 rounded-md border border-border bg-raised px-3 text-left transition-colors hover:border-ink-faint/50"
        >
          <span className="flex flex-col leading-tight">
            <span className="text-xs font-medium text-ink">{me?.user.name ?? "…"}</span>
            <span className="font-mono text-[11px] text-ink-faint">
              {shift ? `${shiftDuration(shift.openedAt)} · ${shift.salesCount} bill${shift.salesCount === 1 ? "" : "s"} · ${rupees(shift.salesTotal)}` : "—"}
            </span>
          </span>
          <Kbd className="hidden xl:inline-flex">F10</Kbd>
        </button>

        <span className="hidden items-center gap-1.5 font-mono text-sm tabular text-ink-muted md:flex" aria-label="Current time">
          <Clock3 className="h-4 w-4" aria-hidden />
          {formatTime(now)}
        </span>
        <Tooltip content="Sign out (your shift stays open)">
          <Button variant="ghost" size="icon-sm" onClick={onLogout} aria-label="Sign out">
            <LogOut className="h-4 w-4" />
          </Button>
        </Tooltip>
      </div>
    </header>
  );
}
