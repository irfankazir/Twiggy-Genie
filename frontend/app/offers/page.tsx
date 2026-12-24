"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Calendar, Check, Copy, Gift, Sparkles, Tag, Truck } from "lucide-react";
import { Navbar } from "@/components/Navbar";
import { useApp } from "@/components/AppProvider";
import { couponsApi, loyaltyApi } from "@/lib/api";
import type { Coupon, LoyaltyBalance } from "@/types";
import { cn, formatINR } from "@/lib/utils";

function formatBadge(c: Coupon) {
  if (c.discount_type === "free_delivery") return "FREE DELIVERY";
  if (c.discount_type === "fixed") return `${formatINR(c.discount_value)} OFF`;
  if (c.discount_type === "first_order") return `${c.discount_value}% OFF · 1ST ORDER`;
  return `${c.discount_value}% OFF`;
}

export default function OffersPage() {
  const { user, cart, showToast } = useApp();
  const [coupons, setCoupons] = useState<Coupon[]>([]);
  const [loyalty, setLoyalty] = useState<LoyaltyBalance | null>(null);
  const [loading, setLoading] = useState(true);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  useEffect(() => {
    couponsApi
      .list()
      .then((res) => setCoupons(res.coupons || []))
      .catch(() => showToast("Failed to load offers.", "error"))
      .finally(() => setLoading(false));
  }, [showToast]);

  useEffect(() => {
    if (user) loyaltyApi.balance().then(setLoyalty).catch(() => {});
    else setLoyalty(null);
  }, [user]);

  const copyCode = (code: string) => {
    navigator.clipboard.writeText(code);
    setCopiedCode(code);
    showToast(`Copied coupon code ${code}`, "success");
    setTimeout(() => setCopiedCode(null), 1800);
  };

  return (
    <div className="min-h-screen bg-cream">
      <Navbar />
      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:px-8">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-brand">
              Save Smarter
            </p>
            <h1 className="mt-1 text-3xl font-bold tracking-tight text-ink">
              Offers & Coupons
            </h1>
            <p className="mt-1 text-sm text-ink-muted">
              Verified backend-validated coupons & loyalty rewards you can apply right in Checkout.
            </p>
          </div>
          {cart.item_count > 0 && (
            <Link
              href="/checkout"
              className="rounded-full bg-brand px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-brand-dark"
            >
              Apply at Checkout ({cart.item_count} item{cart.item_count === 1 ? "" : "s"})
            </Link>
          )}
        </div>

        {/* Loyalty Banner */}
        {user && loyalty && (
          <section className="mt-7 rounded-3xl border border-brand/20 bg-brand p-6 text-white shadow-card">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-accent text-brand">
                  <Gift className="h-6 w-6" />
                </span>
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.14em] text-brand-accent">
                    Twiggy Rewards
                  </p>
                  <h2 className="text-2xl font-bold">{loyalty.points_balance} Points Available</h2>
                  <p className="text-xs text-white/80">
                    {loyalty.earn_rule} · {loyalty.redeem_rule}
                  </p>
                </div>
              </div>
              <Link
                href="/profile#rewards"
                className="rounded-full bg-white px-5 py-2 text-xs font-bold text-brand hover:bg-brand-accent"
              >
                View Rewards History
              </Link>
            </div>
            <div className="mt-4">
              <div className="flex justify-between text-[11px] text-white/80">
                <span>Progress to next {loyalty.next_milestone_points} pt milestone</span>
                <span>{loyalty.points_needed_for_next} pts to go</span>
              </div>
              <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-white/20">
                <div
                  className="h-full rounded-full bg-brand-accent transition-all"
                  style={{ width: `${loyalty.progress_to_next_pct}%` }}
                />
              </div>
            </div>
          </section>
        )}

        {/* Coupons Grid */}
        {loading ? (
          <div className="mt-8 grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {[1, 2, 3, 4, 5, 6].map((i) => (
              <div key={i} className="h-44 animate-pulse rounded-3xl border border-line bg-white" />
            ))}
          </div>
        ) : coupons.length === 0 ? (
          <div className="mt-10 rounded-3xl border border-line bg-white p-12 text-center">
            <Tag className="mx-auto h-8 w-8 text-brand" />
            <p className="mt-3 text-sm font-semibold text-ink">No active coupons right now</p>
            <p className="mt-1 text-xs text-ink-muted">Check back soon for new offers.</p>
          </div>
        ) : (
          <div className="mt-8 grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
            {coupons.map((c) => {
              const Icon = c.discount_type === "free_delivery" ? Truck : c.discount_type === "first_order" ? Sparkles : Tag;
              const isCopied = copiedCode === c.code;
              return (
                <article
                  key={c.coupon_id}
                  className="flex flex-col justify-between rounded-3xl border border-line bg-white p-5 shadow-soft transition hover:border-brand/35 hover:shadow-card"
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-brand-accent-soft px-3 py-1 text-[11px] font-bold text-brand">
                        <Icon className="h-3.5 w-3.5" />
                        {formatBadge(c)}
                      </span>
                      <span className="text-[11px] text-ink-muted">
                        Min {formatINR(c.minimum_order_amount)}
                      </span>
                    </div>

                    <h3 className="mt-3 text-sm font-bold text-ink">{c.description}</h3>

                    <div className="mt-2.5 flex flex-wrap gap-1.5 text-[10px] text-ink-muted">
                      {c.maximum_discount !== null && (
                        <span className="rounded-full bg-cream px-2 py-0.5">
                          Up to {formatINR(c.maximum_discount)}
                        </span>
                      )}
                      {c.applicable_cuisines.length > 0 && (
                        <span className="rounded-full bg-cream px-2 py-0.5">
                          Cuisine: {c.applicable_cuisines.join(", ")}
                        </span>
                      )}
                      {c.applicable_restaurant_ids.length > 0 && (
                        <span className="rounded-full bg-cream px-2 py-0.5">
                          Only: {c.applicable_restaurant_ids.join(", ")}
                        </span>
                      )}
                      <span className="rounded-full bg-cream px-2 py-0.5">
                        Limit {c.per_user_limit}/user
                      </span>
                    </div>
                  </div>

                  <div className="mt-5 flex items-center justify-between gap-2 border-t border-dashed border-line pt-3.5">
                    <div className="min-w-0">
                      <p className="font-mono text-sm font-bold tracking-wider text-brand">
                        {c.code}
                      </p>
                      <p className="flex items-center gap-1 text-[10px] text-ink-muted">
                        <Calendar className="h-3 w-3" />
                        Valid until{" "}
                        {new Date(c.expiry_date).toLocaleDateString("en-IN", {
                          day: "numeric",
                          month: "short",
                          year: "numeric",
                        })}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => copyCode(c.code)}
                      className={cn(
                        "inline-flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition",
                        isCopied
                          ? "bg-emerald-600 text-white"
                          : "border border-brand/30 bg-brand-accent-soft/60 text-brand hover:bg-brand hover:text-white"
                      )}
                    >
                      {isCopied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                      {isCopied ? "Copied" : "Copy"}
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </main>
    </div>
  );
}
