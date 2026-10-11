"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import useSWR from "swr";
import { AnimatePresence, motion } from "framer-motion";
import { AlertTriangle, ArrowRight, CalendarClock, Clock3, IndianRupee, PackageX, QrCode, Receipt, ShoppingBasket, Sparkles, TrendingUp, Wallet } from "lucide-react";
import { AnimatedNumber, Badge, Card, CardHeader, EmptyState, Skeleton, Stat, Tabs, TabsList, TabsTrigger, cn, fadeUp, formatTime, pct, rupees, rupeesCompact, stagger, timeAgo } from "@aisle/ui";
import { swrFetcher } from "@/lib/api";
import { CategoryBars, HourlyChart, PaymentMix, QrImpactChart, SalesTrendChart } from "./charts";
import { PageHeader } from "./shell";
import { Thumb } from "./thumb";

interface Kpi { value: number; previous: number; change: number | null }
interface Summary {
  showMargin: boolean;
  today: { netSales: Kpi; bills: Kpi; averageBasket: Kpi; itemsSold: Kpi; qrShare: Kpi; avgCheckoutSeconds: Kpi; customers: Kpi; grossMarginPct: number | null; expiringThisWeek: number };
  month: { label: string; netSales: Kpi; bills: Kpi; averageBasket: Kpi; customers: Kpi; grossMarginPct: number | null; grossProfit: number | null; projectedNetSales: number; dayOfMonth: number; daysInMonth: number };
  catalog: { totalProducts: number; activeProducts: number; categories: number; pendingRequests: number; outOfStock: number; critical: number; low: number; healthy: number; unitsOnHand: number; inventoryValue: number };
}
interface Charts {
  trend: Array<{ date: string; netSales: number; bills: number }>;
  hourly: Array<{ label: string; today: number; typical: number }>;
  categories: Array<{ department: string; revenue: number; share: number }>;
  payments: Array<{ method: string; amount: number; count: number }>;
  top: Array<{ productId: string; name: string; units: number; revenue: number; imageUrl: string | null }>;
  qr: { series: Array<{ date: string; withQr: number | null; withoutQr: number | null }>; averageWithQr: number | null; averageWithout: number | null; reduction: number | null; adoption: number };
}
interface StockPanel {
  lowStock: Array<{ productId: string; name: string; imageUrl?: string; available: number; reorderLevel: number; status: string }>;
  counts: { out: number; critical: number; low: number };
  expiring: Array<{ _id: string; name: string; imageUrl?: string; daysToExpiry: number; quantityRemaining: number; valueAtRisk: number; urgency: string }>;
  dead: Array<{ productId: string; name: string; imageUrl?: string; onHand: number; stockValue: number; lastSoldAt: string | null }>;
  feed: FeedRow[];
}
interface FeedRow { _id: string; billNumber: string; grandTotal: number; status: string; completedAt: string; itemCount: number; methods: string[]; qr: boolean; cashier?: string; register?: string }

function greeting() {
  const h = Number(new Date().toLocaleString("en-IN", { hour: "numeric", hour12: false, timeZone: "Asia/Kolkata" }));
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}

export function Dashboard({ firstName }: { firstName: string }) {
  const [days, setDays] = useState("30");
  const { data: s } = useSWR<Summary>("/api/dashboard/summary", swrFetcher, { refreshInterval: 30_000 });
  const { data: ch } = useSWR<Charts>(`/api/dashboard/charts?days=${days}`, swrFetcher, { refreshInterval: 60_000, keepPreviousData: true });
  const { data: st, mutate: refreshStock } = useSWR<StockPanel>("/api/dashboard/stock", swrFetcher, { refreshInterval: 60_000 });
  const [feed, setFeed] = useState<FeedRow[]>([]);
  const [live, setLive] = useState(false);

  useEffect(() => {
    if (st?.feed) setFeed(st.feed);
  }, [st?.feed]);

  // Live tills: every completed bill arrives through a MongoDB change stream.
  useEffect(() => {
    const es = new EventSource("/api/events");
    // Serverless hosts recycle the stream every few seconds; don't flicker "offline" for that.
    let grace: ReturnType<typeof setTimeout> | null = null;
    es.addEventListener("hello", () => {
      if (grace) clearTimeout(grace);
      grace = null;
      setLive(true);
    });
    es.onerror = () => {
      grace ??= setTimeout(() => setLive(false), 5000);
    };
    es.addEventListener("sale", (ev) => {
      const e = JSON.parse((ev as MessageEvent).data) as { saleId: string; billNumber: string; grandTotal: number; status: string; itemCount: number; qr: boolean; at: string };
      setFeed((f) => [{ _id: e.saleId, billNumber: e.billNumber, grandTotal: e.grandTotal, status: e.status, completedAt: e.at, itemCount: e.itemCount, methods: [], qr: e.qr }, ...f.filter((x) => x._id !== e.saleId)].slice(0, 12));
    });
    es.addEventListener("stock", () => void refreshStock());
    return () => {
      if (grace) clearTimeout(grace);
      es.close();
    };
  }, [refreshStock]);

  const hourlySpark = ch?.hourly.map((h) => h.today) ?? [];
  const trendSpark = ch?.trend.slice(-14).map((d) => d.netSales) ?? [];

  return (
    <motion.div variants={stagger(0.05)} initial="hidden" animate="show">
      <PageHeader
        eyebrow={new Date().toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", timeZone: "Asia/Kolkata" })}
        title={`${greeting()}, ${firstName}`}
        description="Live view of today's trading, this month against last, and what needs your attention."
        actions={
          <span className={cn("inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs", live ? "border-success/30 text-success" : "border-border text-ink-faint")}>
            <span className={cn("h-2 w-2 rounded-full", live ? "bg-success" : "bg-ink-faint")}>{live && <span className="block h-2 w-2 animate-ping rounded-full bg-success" />}</span>
            {live ? "Live from the tills" : "Connecting…"}
          </span>
        }
      />

      {/* KPIs */}
      <motion.section variants={fadeUp} className="grid grid-cols-2 gap-4 lg:grid-cols-4" aria-label="Today at a glance">
        {!s ? (
          Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-[132px] rounded-xl" />)
        ) : (
          <>
            <Stat label="Sales today" icon={<IndianRupee className="h-4 w-4" />} value={<AnimatedNumber value={s.today.netSales.value / 100} format={(n) => rupeesCompact(n * 100)} />} delta={s.today.netSales.change} hint="vs same time yesterday" spark={hourlySpark} />
            <Stat label="Bills today" icon={<Receipt className="h-4 w-4" />} value={<AnimatedNumber value={s.today.bills.value} />} delta={s.today.bills.change} hint={`${s.today.itemsSold.value} items`} />
            <Stat label="Average bill" icon={<ShoppingBasket className="h-4 w-4" />} value={rupees(s.today.averageBasket.value, { whole: true })} delta={s.today.averageBasket.change} hint="basket value" />
            <Stat label={s.month.label} icon={<TrendingUp className="h-4 w-4" />} value={rupeesCompact(s.month.netSales.value)} delta={s.month.netSales.change} hint={`on pace for ${rupeesCompact(s.month.projectedNetSales)}`} spark={trendSpark} />
          </>
        )}
      </motion.section>

      <motion.section variants={fadeUp} className="mt-4 grid grid-cols-2 gap-4 lg:grid-cols-4" aria-label="Operations">
        {!s ? (
          Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-[112px] rounded-xl" />)
        ) : (
          <>
            {s.showMargin ? (
              <Stat label="Gross margin (month)" icon={<Wallet className="h-4 w-4" />} value={pct(s.month.grossMarginPct, 1)} hint={s.month.grossProfit !== null ? `${rupeesCompact(s.month.grossProfit)} profit` : undefined} />
            ) : (
              <Stat label="Customers today" icon={<Wallet className="h-4 w-4" />} value={String(s.today.customers.value)} delta={s.today.customers.change} hint="loyalty members" />
            )}
            <Stat label="QR express share" icon={<QrCode className="h-4 w-4" />} value={pct(s.today.qrShare.value)} delta={s.today.qrShare.change} hint="bills from phone carts" />
            <Stat label="Avg checkout time" icon={<Clock3 className="h-4 w-4" />} value={`${s.today.avgCheckoutSeconds.value}s`} delta={s.today.avgCheckoutSeconds.change} invertDelta hint="lower is better" />
            <Link href="/inventory" className="block">
              <Stat label="Needs restocking" icon={<PackageX className="h-4 w-4" />} value={String(s.catalog.outOfStock + s.catalog.critical + s.catalog.low)} hint={`${s.catalog.outOfStock} out · ${s.catalog.critical + s.catalog.low} low · of ${s.catalog.totalProducts}`} className="transition-colors hover:border-warning/40" />
            </Link>
          </>
        )}
      </motion.section>

      {/* Trend + live feed */}
      <motion.section variants={fadeUp} className="mt-4 grid gap-4 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader
            title="Net sales by day"
            description={ch ? `${rupees(ch.trend.reduce((a, d) => a + d.netSales, 0), { whole: true })} over ${ch.trend.length} days · ${ch.trend.reduce((a, d) => a + d.bills, 0).toLocaleString("en-IN")} bills` : "Loading…"}
            action={
              <Tabs value={days} onValueChange={setDays}>
                <TabsList>
                  {["7", "30", "90"].map((d) => <TabsTrigger key={d} value={d}>{d}d</TabsTrigger>)}
                </TabsList>
              </Tabs>
            }
          />
          <div className="px-2 pb-3 pt-2">{ch ? <SalesTrendChart data={ch.trend} /> : <Skeleton className="mx-3 h-[260px]" />}</div>
        </Card>
        <Card className="flex flex-col">
          <CardHeader title="Live from the tills" description="Bills as they are paid" />
          <ul className="mt-3 flex-1 space-y-1 overflow-hidden px-3 pb-3" aria-live="polite">
            <AnimatePresence initial={false}>
              {feed.slice(0, 7).map((f) => (
                <motion.li key={f._id} layout initial={{ opacity: 0, y: -10, backgroundColor: "rgb(var(--c-primary) / 0.15)" }} animate={{ opacity: 1, y: 0, backgroundColor: "rgb(var(--c-primary) / 0)" }} transition={{ duration: 0.6 }} className="flex items-center gap-3 rounded-lg px-2 py-2">
                  <span className={cn("grid h-8 w-8 place-items-center rounded-lg", f.qr ? "bg-info/15 text-info" : "bg-raised text-ink-faint")}>{f.qr ? <QrCode className="h-4 w-4" aria-label="QR express" /> : <Receipt className="h-4 w-4" aria-hidden />}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-mono text-xs text-ink">{f.billNumber}</span>
                    <span className="text-[11px] text-ink-faint">{f.itemCount} items{f.register ? ` · ${f.register}` : ""} · {timeAgo(f.completedAt)}</span>
                  </span>
                  {f.status === "voided" ? <Badge tone="danger">Void</Badge> : <span className="font-mono text-sm font-medium">{rupees(f.grandTotal)}</span>}
                </motion.li>
              ))}
            </AnimatePresence>
            {feed.length === 0 && <EmptyState title="No bills yet today" description="They appear here the moment a till takes payment." />}
          </ul>
        </Card>
      </motion.section>

      {/* Today by hour + QR impact */}
      <motion.section variants={fadeUp} className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader title="Today by hour" description="Bars: today. Dashed line: average of the last four same weekdays." />
          <div className="px-2 pb-3 pt-3">{ch ? <HourlyChart data={ch.hourly} /> : <Skeleton className="mx-3 h-[220px]" />}</div>
        </Card>
        <Card>
          <CardHeader
            title="QR express checkout vs scanning"
            description={ch?.qr.reduction ? `Phone-cart bills take ${ch.qr.averageWithQr}s vs ${ch.qr.averageWithout}s — ${Math.round(ch.qr.reduction * 100)}% faster at the till` : "Average seconds at the till per bill"}
            action={ch ? <Badge tone="info"><Sparkles className="h-3 w-3" aria-hidden /> {pct(ch.qr.adoption)} adoption</Badge> : null}
          />
          <div className="px-2 pb-3 pt-3">{ch ? <QrImpactChart data={ch.qr.series} /> : <Skeleton className="mx-3 h-[220px]" />}</div>
        </Card>
      </motion.section>

      {/* Mix + top sellers */}
      <motion.section variants={fadeUp} className="mt-4 grid gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader title="Sales by department" description={`Last ${days} days`} />
          <div className="px-3 pb-4 pt-3">{ch ? <CategoryBars data={ch.categories} /> : <Skeleton className="h-[240px]" />}</div>
        </Card>
        <Card>
          <CardHeader title="Top sellers" description={`By revenue, last ${Math.min(Number(days), 30)} days`} />
          <ol className="space-y-1 px-3 pb-3 pt-3">
            {ch?.top.map((p, i) => (
              <li key={p.productId} className="flex items-center gap-3 rounded-lg px-2 py-1.5 hover:bg-raised">
                <span className="w-4 text-right font-mono text-xs text-ink-faint">{i + 1}</span>
                <Thumb src={p.imageUrl} alt={p.name} size={34} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm">{p.name}</span>
                  <span className="text-[11px] text-ink-faint">{p.units.toLocaleString("en-IN")} sold</span>
                </span>
                <span className="font-mono text-sm">{rupeesCompact(p.revenue)}</span>
              </li>
            )) ?? <Skeleton className="h-[300px]" />}
          </ol>
        </Card>
        <Card>
          <CardHeader title="How customers pay" description={`Share of value, last ${days} days`} />
          <div className="px-5 pb-5 pt-4">{ch ? <PaymentMix data={ch.payments} /> : <Skeleton className="h-[180px]" />}</div>
        </Card>
      </motion.section>

      {/* Attention */}
      <motion.section variants={fadeUp} className="mt-4 grid gap-4 lg:grid-cols-3" aria-label="Needs attention">
        <Card>
          <CardHeader title="Low & out of stock" description={st ? `${st.counts.out} out · ${st.counts.critical} critical · ${st.counts.low} low` : ""} action={<Link href="/inventory" className="inline-flex items-center gap-1 text-xs text-primary hover:underline">All stock <ArrowRight className="h-3 w-3" aria-hidden /></Link>} />
          <ul className="space-y-1 px-3 pb-3 pt-3">
            {st?.lowStock.slice(0, 7).map((r) => (
              <li key={r.productId} className="flex items-center gap-3 rounded-lg px-2 py-1.5">
                <Thumb src={r.imageUrl} alt={r.name} size={32} />
                <span className="min-w-0 flex-1 truncate text-sm">{r.name}</span>
                <Badge tone={r.status === "out_of_stock" ? "danger" : r.status === "critical" ? "warning" : "neutral"} dot>
                  {r.status === "out_of_stock" ? "Out" : `${r.available} left`}
                </Badge>
              </li>
            )) ?? <Skeleton className="h-[240px]" />}
          </ul>
        </Card>
        <Card>
          <CardHeader title="Expiring this week" description="Mark down or move to the front" action={<CalendarClock className="h-4 w-4 text-warning" aria-hidden />} />
          <ul className="space-y-1 px-3 pb-3 pt-3">
            {st && st.expiring.length === 0 && <EmptyState title="Nothing expiring in 7 days" />}
            {st?.expiring.slice(0, 7).map((b) => (
              <li key={b._id} className="flex items-center gap-3 rounded-lg px-2 py-1.5">
                <Thumb src={b.imageUrl} alt={b.name} size={32} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm">{b.name}</span>
                  <span className="text-[11px] text-ink-faint">{b.quantityRemaining} units · {rupeesCompact(b.valueAtRisk)} at risk</span>
                </span>
                <Badge tone={b.daysToExpiry < 0 ? "danger" : b.daysToExpiry <= 3 ? "warning" : "neutral"}>
                  {b.daysToExpiry < 0 ? `Expired ${-b.daysToExpiry}d` : b.daysToExpiry === 0 ? "Today" : `${b.daysToExpiry}d`}
                </Badge>
              </li>
            ))}
          </ul>
        </Card>
        <Card>
          <CardHeader title="Dead stock" description="On the shelf, not sold in 3 weeks" action={<AlertTriangle className="h-4 w-4 text-ink-faint" aria-hidden />} />
          <ul className="space-y-1 px-3 pb-3 pt-3">
            {st && st.dead.length === 0 && <EmptyState title="Everything is moving" />}
            {st?.dead.slice(0, 7).map((d) => (
              <li key={d.productId} className="flex items-center gap-3 rounded-lg px-2 py-1.5">
                <Thumb src={d.imageUrl} alt={d.name} size={32} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm">{d.name}</span>
                  <span className="text-[11px] text-ink-faint">{d.onHand} units · last sold {d.lastSoldAt ? timeAgo(d.lastSoldAt) : "never"}</span>
                </span>
                <span className="font-mono text-xs text-ink-muted">{rupeesCompact(d.stockValue)}</span>
              </li>
            ))}
          </ul>
        </Card>
      </motion.section>

      <p className="mt-6 text-center text-xs text-ink-faint">Updated {s ? formatTime(new Date()) : "…"} · all figures in IST, prices inclusive of GST</p>
    </motion.div>
  );
}
