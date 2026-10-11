"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import useSWR from "swr";
import { motion } from "framer-motion";
import { BadgeCheck, Boxes, LayoutDashboard, LogOut, MonitorSmartphone, PackagePlus, PackageSearch, Tag, Users } from "lucide-react";
import { Logo, TooltipProvider, cn } from "@aisle/ui";
import { ROLE_LABELS, can, type Capability, type StaffRole } from "@aisle/core/client";
import { api, swrFetcher } from "@/lib/api";
import { NAV, type NavItem } from "@/lib/nav";

const ICONS: Record<NavItem["icon"], typeof LayoutDashboard> = {
  dashboard: LayoutDashboard,
  counters: MonitorSmartphone,
  products: PackageSearch,
  add: PackagePlus,
  requests: BadgeCheck,
  inventory: Boxes,
  offers: Tag,
  staff: Users,
};

export interface ShellUser {
  _id: string;
  name: string;
  employeeCode: string;
  roles: StaffRole[];
}

export function Shell({ user, storeName, children }: { user: ShellUser; storeName: string; children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const has = (c: Capability) => can(user, c);
  const publisher = has("products.publish");
  const { data: counts } = useSWR<{ pendingRequests: number }>(has("products.request") ? "/api/requests/count" : null, swrFetcher, { refreshInterval: 20_000 });

  const items = NAV.filter((n) => has(n.cap));
  const active = (href: string) => (href === "/" ? pathname === "/" : pathname === href || (href !== "/products" && pathname.startsWith(`${href}/`)));

  async function signOut() {
    await api("/api/auth/logout", { body: {} }).catch(() => undefined);
    router.replace("/login");
  }

  return (
    <TooltipProvider>
      <div className="grain flex min-h-dvh">
        <aside className="sticky top-0 hidden h-dvh w-64 shrink-0 flex-col border-r border-border bg-surface/60 backdrop-blur lg:flex" aria-label="Main navigation">
          <div className="px-5 pb-6 pt-5">
            <Logo label="Aisle Command" sub={storeName} />
          </div>
          <nav className="flex-1 space-y-0.5 px-3">
            {items.map((item) => {
              const Icon = ICONS[item.icon];
              const isActive = active(item.href);
              const label = !publisher && item.altLabel ? item.altLabel : item.label;
              const badge = item.icon === "requests" && publisher ? counts?.pendingRequests ?? 0 : 0;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={isActive ? "page" : undefined}
                  className={cn(
                    "group relative flex h-10 items-center gap-3 rounded-lg px-3 text-sm font-medium transition-colors duration-fast",
                    isActive ? "text-ink" : "text-ink-muted hover:bg-raised hover:text-ink",
                  )}
                >
                  {isActive && <motion.span layoutId="nav-active" className="absolute inset-0 rounded-lg border border-border bg-raised" transition={{ type: "spring", stiffness: 500, damping: 40 }} />}
                  <Icon className={cn("relative h-4 w-4", isActive && "text-primary")} aria-hidden />
                  <span className="relative flex-1">{label}</span>
                  {badge > 0 && (
                    <span className="relative grid h-5 min-w-5 place-items-center rounded-full bg-accent px-1.5 text-[11px] font-bold text-black" aria-label={`${badge} waiting`}>
                      {badge}
                    </span>
                  )}
                </Link>
              );
            })}
          </nav>
          <div className="m-3 rounded-xl border border-border bg-raised p-3">
            <div className="flex items-center gap-3">
              <span className="grid h-9 w-9 place-items-center rounded-full bg-primary/15 font-display text-sm font-semibold text-primary">
                {user.name.split(" ").map((w) => w[0]).slice(0, 2).join("")}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{user.name}</p>
                <p className="text-xs text-ink-faint">
                  {ROLE_LABELS[user.roles[0]!]} · <span className="font-mono">{user.employeeCode}</span>
                </p>
              </div>
              <button type="button" onClick={signOut} className="grid h-8 w-8 cursor-pointer place-items-center rounded-md text-ink-muted hover:bg-sunken hover:text-ink" aria-label="Sign out">
                <LogOut className="h-4 w-4" />
              </button>
            </div>
          </div>
        </aside>

        {/* Narrow screens: compact top nav */}
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-sticky flex h-14 items-center gap-2 overflow-x-auto border-b border-border bg-bg/90 px-4 backdrop-blur no-scrollbar lg:hidden">
            {items.map((item) => {
              const Icon = ICONS[item.icon];
              return (
                <Link key={item.href} href={item.href} className={cn("flex h-9 shrink-0 items-center gap-2 rounded-md px-3 text-sm", active(item.href) ? "bg-raised text-ink" : "text-ink-muted")}>
                  <Icon className="h-4 w-4" aria-hidden /> {!publisher && item.altLabel ? item.altLabel : item.label}
                </Link>
              );
            })}
          </header>
          <main id="main" className="relative z-raised mx-auto w-full max-w-[1400px] flex-1 px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
            {children}
          </main>
        </div>
      </div>
    </TooltipProvider>
  );
}

export function PageHeader({ title, description, actions, eyebrow }: { title: string; description?: React.ReactNode; actions?: React.ReactNode; eyebrow?: string }) {
  return (
    <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div>
        {eyebrow && <p className="mb-1 text-xs font-medium uppercase tracking-[0.14em] text-primary">{eyebrow}</p>}
        <h1 className="font-display text-[28px] font-semibold leading-tight tracking-tight">{title}</h1>
        {description && <p className="mt-1 max-w-2xl text-sm text-ink-muted">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}
