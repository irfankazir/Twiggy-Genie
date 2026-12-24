"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  BarChart3,
  Bell,
  Boxes,
  CreditCard,
  Download,
  LayoutDashboard,
  Menu,
  MessageSquareWarning,
  PackageCheck,
  Settings,
  ShieldAlert,
  Sparkles,
  Store,
  Tag,
  Users,
  UtensilsCrossed,
  X,
} from "lucide-react";
import { API_BASE, getStoredToken } from "@/lib/api";
import { AdminSupportPanel } from "@/components/AdminSupportPanel";
import { AdminMenuPanel } from "@/components/AdminMenuPanel";
import { AdminInventoryPanel } from "@/components/AdminInventoryPanel";
import { AdminReviewsPanel } from "@/components/AdminReviewsPanel";
import { AdminCouponsPanel } from "@/components/AdminCouponsPanel";
import { cn, formatINR } from "@/lib/utils";

type TabId =
  | "overview"
  | "restaurants"
  | "menu"
  | "orders"
  | "customers"
  | "payments"
  | "coupons"
  | "reviews"
  | "inventory"
  | "notifications"
  | "support"
  | "analytics"
  | "settings";

const NAV_ITEMS: { id: TabId; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: "overview", label: "Overview", icon: LayoutDashboard },
  { id: "restaurants", label: "Restaurants", icon: Store },
  { id: "menu", label: "Menu Management", icon: UtensilsCrossed },
  { id: "orders", label: "Orders", icon: PackageCheck },
  { id: "customers", label: "Customers", icon: Users },
  { id: "payments", label: "Payments", icon: CreditCard },
  { id: "coupons", label: "Coupons & Offers", icon: Tag },
  { id: "reviews", label: "Reviews", icon: MessageSquareWarning },
  { id: "inventory", label: "Inventory", icon: Boxes },
  { id: "notifications", label: "Notifications", icon: Bell },
  { id: "support", label: "Support & Refunds", icon: MessageSquareWarning },
  { id: "analytics", label: "Analytics", icon: BarChart3 },
  { id: "settings", label: "Settings", icon: Settings },
];

async function adminFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const token = getStoredToken();
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(init?.headers || {}),
    },
  });
  if (!res.ok) {
    const err = new Error(`HTTP ${res.status}`) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }
  return res.json();
}

export default function AdminDashboardPage() {
  const [tab, setTab] = useState<TabId>("overview");
  const [mobileNav, setMobileNav] = useState(false);
  const [adminMe, setAdminMe] = useState<{ email: string; role: string } | null>(null);
  const [authState, setAuthState] = useState<"loading" | "ok" | "denied">("loading");
  const [msg, setMsg] = useState("");

  // Data slices (all real backend data)
  const [dash, setDash] = useState<any>(null);
  const [restaurants, setRestaurants] = useState<any[]>([]);
  const [orders, setOrders] = useState<any[]>([]);
  const [customers, setCustomers] = useState<any[]>([]);
  const [payments, setPayments] = useState<any[]>([]);
  const [reviews, setReviews] = useState<any[]>([]);
  const [inventory, setInventory] = useState<any[]>([]);
  const [coupons, setCoupons] = useState<any[]>([]);
  const [analytics, setAnalytics] = useState<any>(null);
  const [auditLogs, setAuditLogs] = useState<any[]>([]);

  // Filters
  const [restSearch, setRestSearch] = useState("");
  const [orderStatusFilter, setOrderStatusFilter] = useState("");

  const toast = (m: string) => {
    setMsg(m);
    setTimeout(() => setMsg(""), 3000);
  };

  useEffect(() => {
    adminFetch<{ email: string; role: string }>("/api/admin/me")
      .then((me) => {
        setAdminMe(me);
        setAuthState("ok");
      })
      .catch(() => setAuthState("denied"));
  }, []);

  const loadTab = useCallback(async (t: TabId) => {
    try {
      if (t === "overview") setDash(await adminFetch("/api/admin/dashboard"));
      else if (t === "restaurants")
        setRestaurants((await adminFetch<{ restaurants: any[] }>(`/api/admin/restaurants?q=${encodeURIComponent(restSearch)}`)).restaurants);
      else if (t === "menu" || t === "inventory")
        setInventory((await adminFetch<{ items: any[] }>("/api/admin/inventory?limit=150")).items);
      else if (t === "orders")
        setOrders((await adminFetch<{ orders: any[] }>(`/api/admin/orders${orderStatusFilter ? `?status=${orderStatusFilter}` : ""}`)).orders);
      else if (t === "customers")
        setCustomers((await adminFetch<{ customers: any[] }>("/api/admin/customers")).customers);
      else if (t === "payments")
        setPayments((await adminFetch<{ payments: any[] }>("/api/admin/payments")).payments);
      else if (t === "coupons")
        setCoupons((await adminFetch<{ coupons: any[] }>("/api/admin/coupons")).coupons);
      else if (t === "reviews")
        setReviews((await adminFetch<{ reviews: any[] }>("/api/admin/reviews")).reviews);
      else if (t === "analytics") setAnalytics(await adminFetch("/api/admin/analytics?days=30"));
      else if (t === "settings" || t === "notifications")
        setAuditLogs((await adminFetch<{ logs: any[] }>("/api/admin/audit-logs?limit=50")).logs);
    } catch {
      // keep existing state cleanly
    }
  }, [restSearch, orderStatusFilter]);

  useEffect(() => {
    if (authState === "ok") loadTab(tab);
  }, [authState, tab, loadTab]);

  const downloadCsv = async (type: "orders" | "restaurants" | "coupons") => {
    const token = getStoredToken();
    const res = await fetch(`${API_BASE}/api/admin/reports?report_type=${type}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) {
      toast("Could not export CSV report.");
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `twiggy_${type}_report.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (authState === "loading") {
    return (
      <div className="flex min-h-screen items-center justify-center bg-cream text-sm text-ink-muted">
        Verifying admin permissions...
      </div>
    );
  }

  if (authState === "denied") {
    return (
      <div className="flex min-h-screen items-center justify-center bg-cream px-4">
        <div className="max-w-md rounded-3xl border border-amber-200 bg-white p-8 text-center shadow-card">
          <ShieldAlert className="mx-auto h-10 w-10 text-amber-600" />
          <h1 className="mt-3 text-xl font-bold text-ink">Admin Access Required</h1>
          <p className="mt-1 text-xs text-ink-muted">
            Sign in with an administrator account (set <code>ADMIN_EMAILS</code> in <code>.env</code> or{" "}
            <code>users.role</code> in PostgreSQL).
          </p>
          <div className="mt-5 flex justify-center gap-3">
            <Link
              href="/admin/login"
              className="rounded-full bg-brand px-5 py-2 text-xs font-semibold text-white"
            >
              Admin Login
            </Link>
            <Link
              href="/"
              className="rounded-full border border-line bg-cream px-5 py-2 text-xs font-semibold text-ink"
            >
              Home
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen bg-cream text-ink">
      {/* Desktop Sidebar */}
      <aside className="hidden w-64 shrink-0 flex-col border-r border-line bg-white p-4 lg:flex">
        <div className="flex items-center gap-2.5 px-2 pb-4 border-b border-line">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand text-brand-accent">
            <Sparkles className="h-5 w-5" />
          </span>
          <div>
            <p className="text-sm font-bold text-ink">Twiggy Admin</p>
            <p className="text-[10px] font-semibold uppercase tracking-wider text-brand">
              {adminMe?.role.replaceAll("_", " ")}
            </p>
          </div>
        </div>

        <nav className="mt-4 flex-1 space-y-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setTab(item.id)}
                className={cn(
                  "flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-semibold transition",
                  active ? "bg-brand text-white" : "text-ink-muted hover:bg-cream hover:text-ink"
                )}
              >
                <Icon className="h-4 w-4" />
                {item.label}
              </button>
            );
          })}
        </nav>

        <Link
          href="/"
          className="mt-4 rounded-xl border border-line bg-cream px-3 py-2 text-center text-xs font-semibold text-ink hover:border-brand/40"
        >
          ← Customer App
        </Link>
      </aside>

      {/* Mobile Sidebar Drawer */}
      {mobileNav && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div className="fixed inset-0 bg-black/40" onClick={() => setMobileNav(false)} />
          <aside className="relative z-10 flex h-full w-64 flex-col bg-white p-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-line pb-3">
              <span className="text-sm font-bold text-ink">Twiggy Admin</span>
              <button onClick={() => setMobileNav(false)}>
                <X className="h-4 w-4" />
              </button>
            </div>
            <nav className="mt-3 flex-1 space-y-1 overflow-y-auto">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    onClick={() => {
                      setTab(item.id);
                      setMobileNav(false);
                    }}
                    className={cn(
                      "flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-semibold",
                      tab === item.id ? "bg-brand text-white" : "text-ink-muted hover:bg-cream"
                    )}
                  >
                    <Icon className="h-4 w-4" />
                    {item.label}
                  </button>
                );
              })}
            </nav>
          </aside>
        </div>
      )}

      {/* Main Content */}
      <main className="min-w-0 flex-1">
        <header className="sticky top-0 z-20 flex h-16 items-center justify-between border-b border-line bg-white/95 px-4 backdrop-blur sm:px-6">
          <div className="flex items-center gap-3">
            <button
              onClick={() => setMobileNav(true)}
              className="flex h-9 w-9 items-center justify-center rounded-xl border border-line bg-cream lg:hidden"
              aria-label="Open menu"
            >
              <Menu className="h-4 w-4" />
            </button>
            <h1 className="text-lg font-bold capitalize text-ink">
              {NAV_ITEMS.find((n) => n.id === tab)?.label}
            </h1>
          </div>
          <div className="flex items-center gap-2 text-xs text-ink-muted">
            {msg && (
              <span className="rounded-full bg-brand-accent-soft px-3 py-1 font-semibold text-brand">
                {msg}
              </span>
            )}
            <span className="hidden sm:inline">{adminMe?.email}</span>
          </div>
        </header>

        <div className="p-4 sm:p-6">
          {/* OVERVIEW */}
          {tab === "overview" && dash && (
            <div className="space-y-6">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
                {[
                  { label: "Customers", value: dash.total_customers },
                  { label: "Restaurants", value: dash.total_restaurants },
                  { label: "Total Orders", value: dash.total_orders },
                  { label: "Pending", value: dash.pending_orders },
                  { label: "Completed", value: dash.completed_orders },
                  { label: "Cancelled", value: dash.cancelled_orders },
                  { label: "Total Revenue", value: formatINR(dash.total_revenue) },
                  { label: "Today Revenue", value: formatINR(dash.today_revenue) },
                  { label: "Avg Order Value", value: formatINR(dash.average_order_value) },
                  { label: "Active Coupons", value: dash.active_coupons },
                ].map((k) => (
                  <div key={k.label} className="rounded-2xl border border-line bg-white p-4 shadow-soft">
                    <p className="text-[11px] font-medium text-ink-muted">{k.label}</p>
                    <p className="mt-1 text-xl font-bold text-ink">{k.value}</p>
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                <section className="rounded-3xl border border-line bg-white p-5 shadow-soft">
                  <h2 className="text-sm font-bold text-ink">Daily Revenue Trend (Last 14 Days)</h2>
                  {dash.daily_series?.length ? (
                    <div className="mt-4 flex h-40 items-end gap-2">
                      {dash.daily_series.map((d: any) => {
                        const maxRev = Math.max(...dash.daily_series.map((x: any) => x.revenue || 1));
                        const pct = Math.max(6, Math.round(((d.revenue || 0) / maxRev) * 100));
                        return (
                          <div key={d.date} className="flex flex-1 flex-col items-center gap-1" title={`${d.date}: ${formatINR(d.revenue)} (${d.orders} orders)`}>
                            <div className="w-full rounded-t-lg bg-brand transition-all" style={{ height: `${pct}%` }} />
                            <span className="text-[9px] text-ink-muted">{d.date.slice(5)}</span>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="mt-6 text-xs text-ink-muted">No completed orders recorded yet.</p>
                  )}
                </section>

                <section className="rounded-3xl border border-line bg-white p-5 shadow-soft">
                  <h2 className="text-sm font-bold text-ink">Top Restaurants by Revenue</h2>
                  {dash.top_restaurants?.length ? (
                    <ul className="mt-3 divide-y divide-line text-xs">
                      {dash.top_restaurants.map((r: any) => (
                        <li key={r.restaurant_id} className="flex items-center justify-between py-2.5">
                          <span className="font-semibold text-ink">{r.name}</span>
                          <span className="text-ink-muted">{r.orders} orders · <strong className="text-brand">{formatINR(r.revenue)}</strong></span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mt-6 text-xs text-ink-muted">No orders yet.</p>
                  )}
                </section>
              </div>
            </div>
          )}

          {/* RESTAURANTS */}
          {tab === "restaurants" && (
            <div className="space-y-4">
              <input
                value={restSearch}
                onChange={(e) => setRestSearch(e.target.value)}
                placeholder="Search restaurants by name, city, or ID..."
                className="w-full max-w-md rounded-xl border border-line bg-white px-4 py-2 text-xs outline-none focus:border-brand"
              />
              <div className="overflow-x-auto rounded-3xl border border-line bg-white shadow-soft">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-line bg-cream/60 text-ink-muted">
                    <tr>
                      <th className="px-4 py-3">ID</th>
                      <th className="px-4 py-3">Name</th>
                      <th className="px-4 py-3">City / Cuisine</th>
                      <th className="px-4 py-3">Rating</th>
                      <th className="px-4 py-3">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {restaurants.map((r) => (
                      <tr key={r.id}>
                        <td className="px-4 py-3 font-mono font-bold text-brand">{r.id}</td>
                        <td className="px-4 py-3 font-semibold">{r.name}</td>
                        <td className="px-4 py-3 text-ink-muted">{r.city} · {r.cuisine}</td>
                        <td className="px-4 py-3">{r.rating}</td>
                        <td className="px-4 py-3">
                          <button
                            onClick={async () => {
                              await adminFetch(`/api/admin/restaurants/${r.id}`, {
                                method: "PUT",
                                body: JSON.stringify({ is_open: !r.is_open }),
                              });
                              toast(`${r.name} updated.`);
                              loadTab("restaurants");
                            }}
                            className={cn(
                              "rounded-full px-3 py-1 text-[10px] font-bold",
                              r.is_open ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700"
                            )}
                          >
                            {r.is_open ? "Open" : "Closed"}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* MENU MANAGEMENT */}
          {tab === "menu" && <AdminMenuPanel onToast={toast} />}

          {/* INVENTORY */}
          {tab === "inventory" && <AdminInventoryPanel onToast={toast} />}

          {/* ORDERS */}
          {tab === "orders" && (
            <div className="space-y-4">
              <select
                value={orderStatusFilter}
                onChange={(e) => setOrderStatusFilter(e.target.value)}
                className="rounded-xl border border-line bg-white px-3 py-2 text-xs outline-none"
              >
                <option value="">All Statuses</option>
                {["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED", "CANCELLED"].map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
              <div className="overflow-x-auto rounded-3xl border border-line bg-white shadow-soft">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-line bg-cream/60 text-ink-muted">
                    <tr>
                      <th className="px-4 py-3">Order ID</th>
                      <th className="px-4 py-3">Restaurant</th>
                      <th className="px-4 py-3">Total</th>
                      <th className="px-4 py-3">Payment</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {orders.map((o) => (
                      <tr key={o.order_id}>
                        <td className="px-4 py-3 font-mono font-bold text-brand">{o.order_id}</td>
                        <td className="px-4 py-3">{o.restaurant_name}</td>
                        <td className="px-4 py-3 font-semibold">{formatINR(o.total)}</td>
                        <td className="px-4 py-3">{o.payment_status}</td>
                        <td className="px-4 py-3 font-semibold">{o.status}</td>
                        <td className="px-4 py-3">
                          {o.status !== "DELIVERED" && o.status !== "CANCELLED" && (
                            <select
                              defaultValue=""
                              onChange={async (e) => {
                                if (!e.target.value) return;
                                await adminFetch(`/api/admin/orders/${o.order_id}/status`, {
                                  method: "PUT",
                                  body: JSON.stringify({ status: e.target.value }),
                                });
                                toast(`Order ${o.order_id} → ${e.target.value}`);
                                loadTab("orders");
                              }}
                              className="rounded-lg border border-line bg-cream px-2 py-1 text-[11px]"
                            >
                              <option value="">Advance...</option>
                              <option value="ACCEPTED">ACCEPTED</option>
                              <option value="PREPARING">PREPARING</option>
                              <option value="OUT_FOR_DELIVERY">OUT_FOR_DELIVERY</option>
                              <option value="DELIVERED">DELIVERED</option>
                              <option value="CANCELLED">CANCELLED</option>
                            </select>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* CUSTOMERS */}
          {tab === "customers" && (
            <div className="overflow-x-auto rounded-3xl border border-line bg-white shadow-soft">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-line bg-cream/60 text-ink-muted">
                  <tr>
                    <th className="px-4 py-3">Name</th>
                    <th className="px-4 py-3">Role</th>
                    <th className="px-4 py-3">Orders</th>
                    <th className="px-4 py-3">Spent</th>
                    <th className="px-4 py-3">Account</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {customers.map((c) => (
                    <tr key={c.user_id}>
                      <td className="px-4 py-3 font-semibold">{c.name}</td>
                      <td className="px-4 py-3">{c.role}</td>
                      <td className="px-4 py-3">{c.orders_count}</td>
                      <td className="px-4 py-3">{formatINR(c.total_spent)}</td>
                      <td className="px-4 py-3">
                        <button
                          onClick={async () => {
                            await adminFetch(`/api/admin/customers/${c.user_id}/status`, {
                              method: "PUT",
                              body: JSON.stringify({ is_suspended: !c.is_suspended }),
                            });
                            toast("Customer status updated.");
                            loadTab("customers");
                          }}
                          className={cn(
                            "rounded-full px-3 py-1 text-[10px] font-bold",
                            c.is_suspended ? "bg-red-50 text-red-700" : "bg-emerald-50 text-emerald-700"
                          )}
                        >
                          {c.is_suspended ? "Suspended" : "Active"}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* PAYMENTS */}
          {tab === "payments" && (
            <div className="overflow-x-auto rounded-3xl border border-line bg-white shadow-soft">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-line bg-cream/60 text-ink-muted">
                  <tr>
                    <th className="px-4 py-3">Payment ID</th>
                    <th className="px-4 py-3">Order ID</th>
                    <th className="px-4 py-3">Method</th>
                    <th className="px-4 py-3">Amount</th>
                    <th className="px-4 py-3">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {payments.map((p) => (
                    <tr key={p.payment_id}>
                      <td className="px-4 py-3 font-mono">{p.payment_id}</td>
                      <td className="px-4 py-3 font-mono text-brand">{p.order_id || "—"}</td>
                      <td className="px-4 py-3 uppercase">{p.payment_method}</td>
                      <td className="px-4 py-3 font-semibold">{formatINR(p.amount)}</td>
                      <td className="px-4 py-3 font-semibold">{p.status}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* COUPONS */}
          {tab === "coupons" && <AdminCouponsPanel onToast={toast} />}

          {/* REVIEWS */}
          {tab === "reviews" && <AdminReviewsPanel onToast={toast} />}

          {/* SUPPORT & REFUNDS */}
          {tab === "support" && <AdminSupportPanel onToast={toast} />}

          {/* ANALYTICS */}
          {tab === "analytics" && analytics && (
            <div className="space-y-6">
              <div className="flex flex-wrap gap-2">
                {(["orders", "restaurants", "coupons"] as const).map((rt) => (
                  <button
                    key={rt}
                    onClick={() => downloadCsv(rt)}
                    className="inline-flex items-center gap-1.5 rounded-full bg-brand px-4 py-2 text-xs font-semibold text-white"
                  >
                    <Download className="h-3.5 w-3.5 text-brand-accent" />
                    Export {rt} CSV
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="rounded-2xl border border-line bg-white p-4">
                  <p className="text-[11px] text-ink-muted">30d Revenue</p>
                  <p className="mt-1 text-xl font-bold">{formatINR(analytics.revenue)}</p>
                </div>
                <div className="rounded-2xl border border-line bg-white p-4">
                  <p className="text-[11px] text-ink-muted">30d Orders</p>
                  <p className="mt-1 text-xl font-bold">{analytics.total_orders}</p>
                </div>
                <div className="rounded-2xl border border-line bg-white p-4">
                  <p className="text-[11px] text-ink-muted">Cancellation Rate</p>
                  <p className="mt-1 text-xl font-bold">{analytics.cancellation_rate_pct}%</p>
                </div>
                <div className="rounded-2xl border border-line bg-white p-4">
                  <p className="text-[11px] text-ink-muted">New Customers</p>
                  <p className="mt-1 text-xl font-bold">{analytics.new_customers}</p>
                </div>
              </div>
            </div>
          )}

          {/* NOTIFICATIONS & SETTINGS / AUDIT LOGS */}
          {(tab === "notifications" || tab === "settings") && (
            <div className="space-y-4">
              <h2 className="text-sm font-bold text-ink">Immutable Administrator Audit Log</h2>
              <div className="overflow-x-auto rounded-3xl border border-line bg-white shadow-soft">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-line bg-cream/60 text-ink-muted">
                    <tr>
                      <th className="px-4 py-3">Action</th>
                      <th className="px-4 py-3">Admin</th>
                      <th className="px-4 py-3">Entity</th>
                      <th className="px-4 py-3">Timestamp</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {auditLogs.map((l) => (
                      <tr key={l.id}>
                        <td className="px-4 py-3 font-semibold text-brand">{l.action}</td>
                        <td className="px-4 py-3 text-ink-muted">{l.admin_role}</td>
                        <td className="px-4 py-3 font-mono">{l.entity_type}:{l.entity_id}</td>
                        <td className="px-4 py-3 text-ink-muted">{new Date(l.created_at).toLocaleString("en-IN")}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
