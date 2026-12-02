import { useState, type ReactNode } from "react";
import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { collection, query, where } from "firebase/firestore";
import { Bell, ChevronRight, LogOut, Menu, PanelLeftClose, PanelLeftOpen, Search, ExternalLink } from "lucide-react";
import { ROLE_LABELS } from "@shared/permissions";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useAuth, useSession } from "@/lib/auth";
import { useCount } from "@/lib/data";
import { db, STOREFRONT_URL } from "@/lib/firebase";
import { cn } from "@/lib/utils";
import { NAV, NAV_GROUPS, SEGMENT_LABELS } from "./nav";

const COLLAPSE_KEY = "ag-admin-sidebar-collapsed";

function readCollapsed() {
  try {
    return localStorage.getItem(COLLAPSE_KEY) === "1";
  } catch {
    return false;
  }
}

function SidebarNav({ collapsed, onNavigate }: { collapsed: boolean; onNavigate?: () => void }) {
  const { can } = useAuth();
  const path = useRouterState({ select: (s) => s.location.pathname });
  const isActive = (to: string) => (to === "/admin" ? path === "/admin" || path === "/admin/" : to === "/admin/settings" ? path === "/admin/settings" || path === "/admin/settings/" : path.startsWith(to));
  return (
    <nav aria-label="Admin" className="flex-1 overflow-y-auto px-2 py-3">
      {NAV_GROUPS.map((g) => {
        const items = NAV.filter((n) => n.group === g && can(n.perm));
        if (!items.length) return null;
        return (
          <div key={g} className="mb-3">
            {!collapsed && <p className="eyebrow px-2.5 pb-1 text-muted-foreground">{g}</p>}
            <ul className="space-y-0.5">
              {items.map((n) => {
                const active = isActive(n.to);
                return (
                  <li key={n.to}>
                    <Link
                      to={n.to}
                      onClick={onNavigate}
                      title={collapsed ? n.label : undefined}
                      aria-current={active ? "page" : undefined}
                      className={cn(
                        "flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-[13px] transition-colors",
                        active ? "bg-primary text-primary-foreground" : "text-foreground/80 hover:bg-alice hover:text-foreground",
                        collapsed && "justify-center px-0",
                      )}
                    >
                      <n.icon className="size-4 shrink-0" aria-hidden />
                      {!collapsed && <span className="truncate">{n.label}</span>}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
    </nav>
  );
}

function Logo({ collapsed }: { collapsed: boolean }) {
  return (
    <Link to="/admin" className="flex h-14 items-center gap-2 border-b px-4">
      <span className="grid size-7 shrink-0 place-items-center rounded bg-primary font-serif text-base font-semibold text-primary-foreground">A</span>
      {!collapsed && (
        <span className="leading-tight">
          <span className="block font-serif text-[15px] font-semibold tracking-[0.12em]">THE AFTER GLOW</span>
          <span className="block text-[10px] uppercase tracking-widest text-muted-foreground">Admin</span>
        </span>
      )}
    </Link>
  );
}

function Breadcrumbs() {
  const path = useRouterState({ select: (s) => s.location.pathname });
  const parts = path.split("/").filter(Boolean);
  const crumbs = parts.map((p, i) => ({ label: SEGMENT_LABELS[p] ?? (i > 0 && parts[i - 1] !== "admin" ? "Details" : p), to: "/" + parts.slice(0, i + 1).join("/") }));
  if (crumbs.length <= 1) return <span className="text-sm font-medium">Overview</span>;
  return (
    <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1 text-sm">
      {crumbs.map((c, i) => (
        <span key={c.to} className="flex min-w-0 items-center gap-1">
          {i > 0 && <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />}
          {i === crumbs.length - 1 ? (
            <span className="truncate font-medium">{c.label}</span>
          ) : (
            <Link to={c.to} className="truncate text-muted-foreground hover:text-foreground">
              {c.label}
            </Link>
          )}
        </span>
      ))}
    </nav>
  );
}

/** Jump straight to orders, products or customers matching a term. */
function GlobalSearch() {
  const navigate = useNavigate();
  const { can } = useAuth();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const targets = [
    can("orders.read") && { label: "Orders", to: "/admin/orders" },
    can("catalog.read") && { label: "Products", to: "/admin/products" },
    can("customers.read") && { label: "Customers", to: "/admin/customers" },
  ].filter(Boolean) as { label: string; to: string }[];
  const go = (to: string) => {
    setOpen(false);
    void navigate({ to, search: { q: q.trim() } as never });
    setQ("");
  };
  return (
    <div className="relative hidden w-72 md:block">
      <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
      <input
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(!!e.target.value.trim());
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && targets[0] && q.trim()) go(/^(ag-|[+\d\s-]{7,})/i.test(q.trim()) && can("orders.read") ? "/admin/orders" : targets[0].to);
          if (e.key === "Escape") setOpen(false);
        }}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        placeholder="Search orders, products, customers…"
        aria-label="Global search"
        className="h-9 w-full rounded-md border border-input bg-background pl-8 pr-3 text-sm outline-none focus:ring-1 focus:ring-ring"
      />
      {open && targets.length > 0 && (
        <ul className="absolute inset-x-0 top-10 z-50 rounded-md border bg-popover p-1 shadow-md">
          {targets.map((t) => (
            <li key={t.to}>
              <button type="button" onMouseDown={() => go(t.to)} className="w-full rounded px-2 py-1.5 text-left text-sm hover:bg-accent">
                Search <strong>{t.label}</strong> for “{q.trim()}”
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Live operational alerts, from cheap count() aggregations refreshed every 2 minutes. */
function Notifications() {
  const { can } = useAuth();
  const every = 120_000;
  const pending = useCount(["orders", "pending_confirmation"], query(collection(db, "orders"), where("status", "==", "pending_confirmation")), { enabled: can("orders.read"), refetchInterval: every });
  const lowStock = useCount(["products", "out_of_stock"], query(collection(db, "products"), where("availability", "==", "out_of_stock")), { enabled: can("catalog.read"), refetchInterval: every });
  const reviews = useCount(["reviews", "pending"], query(collection(db, "reviews"), where("status", "==", "pending")), { enabled: can("reviews.read"), refetchInterval: every });
  const items = [
    { n: pending.data ?? 0, label: "COD orders awaiting confirmation", to: "/admin/orders", search: { status: "pending_confirmation" } },
    { n: lowStock.data ?? 0, label: "products out of stock", to: "/admin/inventory", search: { filter: "out" } },
    { n: reviews.data ?? 0, label: "reviews awaiting moderation", to: "/admin/reviews", search: {} },
  ].filter((i) => i.n > 0);
  const total = items.reduce((n, i) => n + i.n, 0);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" className="relative" aria-label={`Notifications${total ? `: ${total}` : ""}`}>
          <Bell />
          {total > 0 && <span className="absolute right-1 top-1 grid min-w-4 place-items-center rounded-full bg-primary px-1 text-[10px] font-semibold text-primary-foreground">{total > 99 ? "99+" : total}</span>}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-72">
        <DropdownMenuLabel>Needs attention</DropdownMenuLabel>
        <DropdownMenuSeparator />
        {items.length === 0 ? (
          <p className="px-2 py-3 text-sm text-muted-foreground">You're all caught up.</p>
        ) : (
          items.map((i) => (
            <DropdownMenuItem key={i.label} asChild>
              <Link to={i.to} search={i.search as never}>
                <span className="font-semibold tabular">{i.n}</span> {i.label}
              </Link>
            </DropdownMenuItem>
          ))
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function Profile() {
  const s = useSession();
  const { signOut } = useAuth();
  const initials = s.displayName.split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button className="flex items-center gap-2 rounded-md px-1.5 py-1 hover:bg-accent" aria-label="Account menu">
          <span className="grid size-8 place-items-center rounded-full bg-ink text-xs font-semibold text-white">{initials}</span>
          <span className="hidden text-left leading-tight lg:block">
            <span className="block max-w-36 truncate text-[13px] font-medium">{s.displayName}</span>
            <span className="block text-[11px] text-muted-foreground">{ROLE_LABELS[s.role]}</span>
          </span>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuLabel className="font-normal">
          <p className="truncate text-sm font-medium">{s.displayName}</p>
          <p className="truncate text-xs text-muted-foreground">{s.user.email}</p>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        {STOREFRONT_URL && (
          <DropdownMenuItem asChild>
            <a href={STOREFRONT_URL} target="_blank" rel="noreferrer"><ExternalLink /> View storefront</a>
          </DropdownMenuItem>
        )}
        <DropdownMenuItem onClick={() => void signOut()}>
          <LogOut /> Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function AdminShell({ children }: { children: ReactNode }) {
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const [mobile, setMobile] = useState(false);
  const toggle = () => {
    setCollapsed((c) => {
      try {
        localStorage.setItem(COLLAPSE_KEY, c ? "0" : "1");
      } catch {
        /* storage unavailable */
      }
      return !c;
    });
  };
  return (
    <div className="flex min-h-screen">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded focus:bg-card focus:px-3 focus:py-2">Skip to content</a>
      <aside className={cn("sticky top-0 hidden h-screen shrink-0 flex-col border-r bg-card transition-[width] lg:flex", collapsed ? "w-16" : "w-60")}>
        <Logo collapsed={collapsed} />
        <SidebarNav collapsed={collapsed} />
        <button onClick={toggle} className="flex items-center gap-2 border-t px-4 py-3 text-xs text-muted-foreground hover:text-foreground" aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}>
          {collapsed ? <PanelLeftOpen className="size-4" /> : <><PanelLeftClose className="size-4" /> Collapse</>}
        </button>
      </aside>
      <Sheet open={mobile} onOpenChange={setMobile}>
        <SheetContent side="left" className="flex w-64 flex-col p-0">
          <SheetTitle className="sr-only">Navigation</SheetTitle>
          <Logo collapsed={false} />
          <SidebarNav collapsed={false} onNavigate={() => setMobile(false)} />
        </SheetContent>
      </Sheet>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b bg-card/95 px-4 backdrop-blur">
          <Button variant="ghost" size="icon" className="lg:hidden" aria-label="Open navigation" onClick={() => setMobile(true)}>
            <Menu />
          </Button>
          <div className="min-w-0 flex-1">
            <Breadcrumbs />
          </div>
          <GlobalSearch />
          <Notifications />
          <Profile />
        </header>
        <main id="main" className="mx-auto w-full max-w-[1400px] flex-1 px-4 py-6 lg:px-8">
          {children}
        </main>
      </div>
    </div>
  );
}
