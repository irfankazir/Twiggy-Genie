"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Bell, Check, Copy, Gift, ShieldCheck, Wrench } from "lucide-react";
import { Navbar } from "@/components/Navbar";
import { FavouritesCard, OrderAgainPanel } from "@/components/OrderAgainSection";
import { useApp } from "@/components/AppProvider";
import { api, loyaltyApi, notificationsApi } from "@/lib/api";
import type { LoyaltyBalance, LoyaltyTransaction, NotificationPreferences } from "@/types";
import { ALLERGENS, CITIES, DIETS, cn } from "@/lib/utils";

export default function ProfilePage() {
  const { user, loadingAuth, refreshUser, showToast } = useApp();
  const [fullName, setFullName] = useState("");
  const [city, setCity] = useState("Bengaluru");
  const [address, setAddress] = useState("");
  const [diet, setDiet] = useState("veg");
  const [allergens, setAllergens] = useState<string[]>([]);
  const [budget, setBudget] = useState(500);
  const [saving, setSaving] = useState(false);
  const [copied, setCopied] = useState(false);
  const [notifPrefs, setNotifPrefs] = useState<NotificationPreferences | null>(null);
  const [savingNotifPrefs, setSavingNotifPrefs] = useState(false);
  const [loyalty, setLoyalty] = useState<LoyaltyBalance | null>(null);
  const [loyaltyTx, setLoyaltyTx] = useState<LoyaltyTransaction[]>([]);

  useEffect(() => {
    if (user) {
      setFullName(user.full_name);
      setCity(user.city);
      setAddress(user.address);
      setDiet(user.diet);
      setAllergens(user.allergens || []);
      setBudget(user.default_budget);
      notificationsApi.getPreferences().then(setNotifPrefs).catch(() => {});
      loyaltyApi.balance().then(setLoyalty).catch(() => {});
      loyaltyApi.transactions(10).then((r) => setLoyaltyTx(r.transactions || [])).catch(() => {});
    }
  }, [user]);

  const handleToggleNotifPref = async (
    key: "order_notifications" | "payment_notifications" | "promo_notifications" | "in_app_enabled" | "email_enabled"
  ) => {
    if (!notifPrefs) return;
    const nextVal = !notifPrefs[key];
    setNotifPrefs({ ...notifPrefs, [key]: nextVal });
    setSavingNotifPrefs(true);
    try {
      const updated = await notificationsApi.updatePreferences({ [key]: nextVal });
      setNotifPrefs(updated);
      showToast("Notification preference saved.", "success");
    } catch {
      setNotifPrefs(notifPrefs);
      showToast("Failed to update notification preference.", "error");
    } finally {
      setSavingNotifPrefs(false);
    }
  };

  const mcpSnippet = JSON.stringify(
    {
      mcpServers: {
        "twiggy-genie": {
          url: "http://localhost:8001/mcp",
          headers: {
            Authorization: "Bearer <YOUR_TOKEN_FROM_POST_/api/eval/token>",
          },
        },
      },
    },
    null,
    2
  );

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api.updateProfile({
        full_name: fullName,
        city,
        address,
        diet,
        allergens,
        default_budget: budget,
      });
      await refreshUser();
      showToast("Profile updated! Guardrails refreshed.", "success");
    } catch (err: unknown) {
      const e2 = err as { message?: string };
      showToast(e2.message || "Update failed.", "error");
    } finally {
      setSaving(false);
    }
  };

  if (loadingAuth) {
    return (
      <div className="min-h-screen bg-cream">
        <Navbar />
        <div className="py-20 text-center text-sm text-ink-muted">Loading profile...</div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-cream">
      <Navbar />
      <main className="mx-auto max-w-4xl px-4 py-8 sm:px-6 lg:px-8">
        <h1 className="text-3xl font-bold tracking-tight text-ink">Profile & MCP Setup</h1>
        <p className="mt-1 text-sm text-ink-muted">
          Manage your dietary safety profile and connect external MCP clients.
        </p>

        {!user ? (
          <div className="mt-8 rounded-3xl border border-line bg-white p-10 text-center shadow-soft">
            <p className="text-sm text-ink-muted">Sign in to edit your profile.</p>
            <Link
              href="/auth"
              className="mt-4 inline-flex rounded-full bg-brand px-6 py-2.5 text-sm font-semibold text-white"
            >
              Sign in / Sign up
            </Link>
          </div>
        ) : (
          <form
            onSubmit={handleSave}
            className="mt-7 space-y-5 rounded-3xl border border-line bg-white p-6 shadow-card sm:p-8"
          >
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="text-xs font-semibold text-ink">Full name</label>
                <input
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-line bg-cream/40 px-3.5 py-2.5 text-sm outline-none focus:border-brand focus:bg-white"
                />
              </div>
              <div>
                <label className="text-xs font-semibold text-ink">City</label>
                <select
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-line bg-cream/40 px-3.5 py-2.5 text-sm outline-none focus:border-brand focus:bg-white"
                >
                  {CITIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div className="sm:col-span-2">
                <label className="text-xs font-semibold text-ink">Delivery address</label>
                <input
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-line bg-cream/40 px-3.5 py-2.5 text-sm outline-none focus:border-brand focus:bg-white"
                />
              </div>
              <div>
                <label className="text-xs font-semibold text-ink">Default budget (₹)</label>
                <input
                  type="number"
                  min={100}
                  max={50000}
                  value={budget}
                  onChange={(e) => setBudget(Number(e.target.value) || 500)}
                  className="mt-1.5 w-full rounded-xl border border-line bg-cream/40 px-3.5 py-2.5 text-sm outline-none focus:border-brand focus:bg-white"
                />
              </div>
            </div>

            <div>
              <label className="text-xs font-semibold text-ink">Dietary preference</label>
              <div className="mt-2 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                {DIETS.map((d) => (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => setDiet(d.id)}
                    className={cn(
                      "rounded-2xl border p-3 text-left transition",
                      diet === d.id
                        ? "border-brand bg-brand-accent-soft/70"
                        : "border-line bg-cream/40 hover:border-brand/30"
                    )}
                  >
                    <p className="text-xs font-bold text-ink">{d.label}</p>
                    <p className="mt-0.5 text-[10px] text-ink-muted">{d.desc}</p>
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="text-xs font-semibold text-ink">Declared allergens</label>
              <div className="mt-2 flex flex-wrap gap-2">
                {ALLERGENS.map((a) => {
                  const active = allergens.includes(a.id);
                  return (
                    <button
                      key={a.id}
                      type="button"
                      onClick={() =>
                        setAllergens((prev) =>
                          prev.includes(a.id) ? prev.filter((x) => x !== a.id) : [...prev, a.id]
                        )
                      }
                      className={cn(
                        "rounded-full border px-3.5 py-1.5 text-xs font-medium transition",
                        active
                          ? "border-red-300 bg-red-50 text-red-800"
                          : "border-line bg-white text-ink-muted"
                      )}
                    >
                      {active ? `No ${a.label}` : a.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 rounded-full bg-brand px-7 py-2.5 text-sm font-semibold text-white transition hover:bg-brand-dark disabled:opacity-60"
            >
              <ShieldCheck className="h-4 w-4 text-brand-accent" />
              {saving ? "Saving..." : "Save Safety Profile"}
            </button>
          </form>
        )}

        {/* Loyalty Rewards Section */}
        {user && loyalty && (
          <section
            id="rewards"
            className="mt-8 rounded-3xl border border-line bg-white p-6 shadow-soft sm:p-8"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand text-brand-accent">
                  <Gift className="h-4 w-4" />
                </span>
                <div>
                  <h2 className="text-base font-bold text-ink">Loyalty Rewards</h2>
                  <p className="text-xs text-ink-muted">
                    {loyalty.earn_rule} · {loyalty.redeem_rule}
                  </p>
                </div>
              </div>
              <Link href="/offers" className="text-xs font-semibold text-brand hover:underline">
                Browse Offers →
              </Link>
            </div>

            <div className="mt-5 grid grid-cols-3 gap-3">
              <div className="rounded-2xl border border-line bg-cream/50 p-4 text-center">
                <p className="text-2xl font-bold text-brand">{loyalty.points_balance}</p>
                <p className="text-[11px] text-ink-muted">Available</p>
              </div>
              <div className="rounded-2xl border border-line bg-cream/50 p-4 text-center">
                <p className="text-2xl font-bold text-ink">{loyalty.total_points_earned}</p>
                <p className="text-[11px] text-ink-muted">Total Earned</p>
              </div>
              <div className="rounded-2xl border border-line bg-cream/50 p-4 text-center">
                <p className="text-2xl font-bold text-ink">{loyalty.total_points_redeemed}</p>
                <p className="text-[11px] text-ink-muted">Redeemed</p>
              </div>
            </div>

            <div className="mt-4">
              <div className="flex justify-between text-[11px] text-ink-muted">
                <span>Next reward milestone ({loyalty.next_milestone_points} pts)</span>
                <span>{loyalty.points_needed_for_next} pts away</span>
              </div>
              <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-cream">
                <div
                  className="h-full rounded-full bg-brand transition-all"
                  style={{ width: `${loyalty.progress_to_next_pct}%` }}
                />
              </div>
            </div>

            <div className="mt-5">
              <h3 className="text-xs font-bold uppercase tracking-wider text-ink-muted">
                Recent Transactions
              </h3>
              {loyaltyTx.length === 0 ? (
                <p className="mt-2 text-xs text-ink-muted">
                  No reward transactions yet — complete a delivered order to earn points!
                </p>
              ) : (
                <ul className="mt-2 divide-y divide-line">
                  {loyaltyTx.map((tx) => (
                    <li key={tx.transaction_id} className="flex items-center justify-between py-2.5 text-xs">
                      <span className="text-ink">{tx.description}</span>
                      <span
                        className={cn(
                          "ml-3 shrink-0 font-bold",
                          tx.points >= 0 ? "text-emerald-700" : "text-red-700"
                        )}
                      >
                        {tx.points >= 0 ? `+${tx.points}` : tx.points} pts
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>
        )}

        {/* Order Again (Real Order History Only) */}
        {user && (
          <div className="mt-8">
            <OrderAgainPanel redirectToCart />
          </div>
        )}

        {/* Saved Favourites */}
        {user && <FavouritesCard />}

        {/* Notification Preferences */}
        {user && (
          <section
            id="notifications"
            className="mt-8 rounded-3xl border border-line bg-white p-6 shadow-soft sm:p-8"
          >
            <div className="flex items-center gap-2.5">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand-accent-soft text-brand">
                <Bell className="h-4 w-4" />
              </span>
              <div>
                <h2 className="text-base font-bold text-ink">Notification Preferences</h2>
                <p className="text-xs text-ink-muted">
                  Control real-time order, payment, and optional promotional alerts.
                </p>
              </div>
            </div>

            {notifPrefs ? (
              <div className="mt-5 divide-y divide-line">
                {(
                  [
                    {
                      key: "order_notifications",
                      label: "Order status notifications",
                      desc: "Live updates when orders are placed, accepted, prepared, out for delivery, delivered, or cancelled.",
                    },
                    {
                      key: "payment_notifications",
                      label: "Payment & refund notifications",
                      desc: "Alerts for payment success, failures, refund initiation, and completion.",
                    },
                    {
                      key: "promo_notifications",
                      label: "Promotional notifications (opt-in)",
                      desc: "Offers and curated dish highlights. Disabled by default.",
                    },
                    {
                      key: "in_app_enabled",
                      label: "In-app notification center",
                      desc: "Show live SSE alerts and unread badge in the navigation bar.",
                    },
                    {
                      key: "email_enabled",
                      label: "Email notifications",
                      desc: notifPrefs.email_configured
                        ? "Receive order updates via email."
                        : "SMTP is not configured on this server yet; preference is saved for future email delivery.",
                    },
                  ] as const
                ).map((item) => {
                  const checked = Boolean(notifPrefs[item.key]);
                  return (
                    <div key={item.key} className="flex items-center justify-between gap-4 py-3.5">
                      <div>
                        <p className="text-sm font-semibold text-ink">{item.label}</p>
                        <p className="text-xs text-ink-muted">{item.desc}</p>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={checked}
                        disabled={savingNotifPrefs}
                        onClick={() => handleToggleNotifPref(item.key)}
                        className={cn(
                          "relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors disabled:opacity-60",
                          checked ? "bg-brand" : "bg-line"
                        )}
                      >
                        <span
                          className={cn(
                            "inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform",
                            checked ? "translate-x-6" : "translate-x-1"
                          )}
                        />
                      </button>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="mt-4 h-24 animate-pulse rounded-2xl bg-cream" />
            )}
          </section>
        )}

        {/* External MCP Connection Card */}
        <section className="mt-8 rounded-3xl border border-line bg-white p-6 shadow-soft sm:p-8">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand text-brand-accent">
                <Wrench className="h-4 w-4" />
              </span>
              <div>
                <h2 className="text-base font-bold text-ink">Connect External MCP Clients</h2>
                <p className="text-xs text-ink-muted">
                  Claude Desktop · Cursor · MCP Inspector (Streamable HTTP)
                </p>
              </div>
            </div>
            <button
              onClick={() => {
                navigator.clipboard.writeText(mcpSnippet);
                setCopied(true);
                setTimeout(() => setCopied(false), 1800);
              }}
              className="inline-flex items-center gap-1.5 rounded-full border border-line bg-cream px-3.5 py-1.5 text-xs font-semibold text-ink hover:border-brand/40"
            >
              {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? "Copied" : "Copy JSON"}
            </button>
          </div>
          <pre className="mt-4 overflow-x-auto rounded-2xl bg-ink p-4 text-xs leading-relaxed text-brand-accent">
            {mcpSnippet}
          </pre>
        </section>
      </main>
    </div>
  );
}
