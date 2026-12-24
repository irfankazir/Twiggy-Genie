"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { motion } from "framer-motion";
import {
  ArrowRight,
  Clock,
  Copy,
  Lock,
  Search,
  ShieldCheck,
  Sparkles,
  Star,
  Tag,
  X,
  Zap,
} from "lucide-react";
import { Navbar } from "@/components/Navbar";
import { RestaurantIdentityBanner } from "@/components/RestaurantIdentityBanner";
import {
  RecommendationDishCard,
  type RecommendedDish,
} from "@/components/RecommendationDishCard";
import { OrderAgainPanel } from "@/components/OrderAgainSection";
import { useApp } from "@/components/AppProvider";
import { api, couponsApi } from "@/lib/api";
import type { Coupon, Restaurant } from "@/types";
import { CUISINES, getCuisineImage } from "@/lib/utils";

type RecRestaurant = Restaurant & {
  reasons?: string[];
  score?: number;
  user_feedback?: string | null;
};

const SAMPLE_PROMPTS = [
  "Spicy veg under ₹300 in 30 min",
  "Suggest a vegetarian dinner",
  "Find South Indian nearby",
  "Dessert under ₹150",
];

const STEPS = [
  {
    num: "01",
    title: "Ask Genie naturally",
    desc: "Share cravings, budget, spice level, or delivery window. Your dietary and allergen profile is applied automatically.",
    icon: Sparkles,
  },
  {
    num: "02",
    title: "Verified via MCP",
    desc: "Every restaurant search, menu check, and cart update executes through the authenticated Twiggy MCP server.",
    icon: ShieldCheck,
  },
  {
    num: "03",
    title: "Confirm & track live",
    desc: "Review a bound order preview with full price breakdown before anything is placed, then follow real-time status updates.",
    icon: Zap,
  },
];

export default function LandingPage() {
  const router = useRouter();
  const { user, addDishToCart, showToast } = useApp();

  const [prompt, setPrompt] = useState("");
  const [recRests, setRecRests] = useState<RecRestaurant[]>([]);
  const [recRestsPersonalized, setRecRestsPersonalized] = useState(false);
  const [geniePicks, setGeniePicks] = useState<RecommendedDish[]>([]);
  const [popularNear, setPopularNear] = useState<{ label: string; items: RecRestaurant[] }>({
    label: "",
    items: [],
  });
  const [trendingDishes, setTrendingDishes] = useState<{ label: string; items: RecommendedDish[] }>(
    { label: "", items: [] }
  );
  const [freqOrdered, setFreqOrdered] = useState<RecommendedDish[]>([]);
  const [recentlyViewed, setRecentlyViewed] = useState<RecommendedDish[]>([]);
  const [similarFavs, setSimilarFavs] = useState<RecommendedDish[]>([]);
  const [offers, setOffers] = useState<Coupon[]>([]);
  const [loading, setLoading] = useState(true);
  const [meta, setMeta] = useState<{ total_restaurants: number } | null>(null);

  const [similarModal, setSimilarModal] = useState<{
    title: string;
    items: RecommendedDish[];
    loading: boolean;
  } | null>(null);

  const loadRecommendations = useCallback(async () => {
    setLoading(true);
    try {
      const [rr, rd, tr, m, cp] = await Promise.all([
        api.recRestaurants({ limit: 9 }),
        api.recDishes({ limit: 8 }),
        api.recTrending(6),
        api.restaurantsMeta(),
        couponsApi.list().catch(() => ({ coupons: [] as Coupon[] })),
      ]);
      setRecRests(rr.items);
      setRecRestsPersonalized(rr.personalized);
      setGeniePicks(rd.items);
      setPopularNear({ label: tr.popular_near_you.label, items: tr.popular_near_you.items });
      setTrendingDishes({ label: tr.trending_dishes.label, items: tr.trending_dishes.items });
      setFreqOrdered(tr.frequently_ordered.items);
      setRecentlyViewed(tr.recently_viewed.items);
      setSimilarFavs(tr.similar_to_favourites.items);
      setMeta({ total_restaurants: m.total_restaurants });
      setOffers((cp.coupons || []).filter((c) => c.is_active).slice(0, 4));
    } catch {
      // keep clean empty state
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadRecommendations();
  }, [loadRecommendations, user?.user_id, user?.diet, user?.city]);

  const quickDeliveryRests = useMemo(() => {
    return [...recRests]
      .filter((r) => typeof r.eta_minutes === "number" && r.eta_minutes > 0)
      .sort((a, b) => (a.eta_minutes ?? 999) - (b.eta_minutes ?? 999))
      .slice(0, 4);
  }, [recRests]);

  const handleFeedback = async (
    dishId: string,
    fb: "like" | "dislike" | "favorite" | "clear"
  ) => {
    if (!user) {
      showToast("Sign in to save likes, dislikes, and favourites.", "info");
      return;
    }
    try {
      const res = await api.recFeedback("dish", dishId, fb);
      const apply = (list: RecommendedDish[]) =>
        fb === "dislike"
          ? list.filter((d) => d.id !== dishId)
          : list.map((d) => (d.id === dishId ? { ...d, user_feedback: res.feedback } : d));
      setGeniePicks((p) => apply(p));
      setTrendingDishes((p) => ({ ...p, items: apply(p.items) }));
      setSimilarFavs((p) => apply(p));
      showToast(
        fb === "clear"
          ? "Feedback cleared"
          : fb === "favorite"
          ? "Added to favourites!"
          : fb === "like"
          ? "Liked — future picks will prioritize similar dishes."
          : "Hidden — Genie won't recommend this dish again.",
        "success"
      );
    } catch (err: unknown) {
      const e = err as { message?: string };
      showToast(e.message || "Could not save feedback.", "error");
    }
  };

  const openSimilar = async (dish: RecommendedDish) => {
    setSimilarModal({ title: dish.name, items: [], loading: true });
    try {
      const res = await api.recSimilar(dish.id, 6);
      setSimilarModal({ title: res.reference_dish.name, items: res.items, loading: false });
      if (user) api.recordView("dish", dish.id).catch(() => {});
    } catch {
      setSimilarModal(null);
      showToast("Could not load similar dishes.", "error");
    }
  };

  const submitPrompt = (e: React.FormEvent) => {
    e.preventDefault();
    const q = prompt.trim();
    router.push(q ? `/chat?q=${encodeURIComponent(q)}` : "/chat");
  };

  const copyOfferCode = (code: string) => {
    navigator.clipboard.writeText(code).catch(() => {});
    showToast(`Copied coupon code ${code}`, "success");
  };

  return (
    <div className="min-h-screen bg-cream text-ink">
      <Navbar />

      {/* Swiggy-inspired Luxury Dark Hero Band */}
      <section className="relative overflow-hidden border-b border-line bg-brand text-white">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-24 -top-24 h-80 w-80 rounded-full bg-brand-accent/15 blur-3xl"
        />
        <div className="relative mx-auto max-w-7xl px-4 py-10 sm:px-6 sm:py-14 lg:px-8 lg:py-16">
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.35 }}
            className="mx-auto max-w-3xl text-center"
          >
            <span className="inline-flex items-center gap-2 rounded-full border border-brand-accent/35 bg-white/10 px-3.5 py-1 text-[11px] font-semibold text-brand-accent">
              <Sparkles className="h-3.5 w-3.5" />
              AI-powered discovery · Backend-enforced safety
            </span>

            <h1 className="mt-4 text-3xl font-bold leading-[1.08] tracking-tight sm:text-5xl">
              Your cravings. <span className="text-brand-accent">Your Genie.</span>
            </h1>

            <p className="mx-auto mt-3 max-w-2xl text-sm leading-relaxed text-white/75 sm:text-base">
              Order from {meta?.total_restaurants || 120} curated kitchens &amp; 3,000 verified dishes — or let Genie find the safest, fastest match in seconds.
            </p>

            {/* Dual-purpose search / AI composer */}
            <form
              onSubmit={submitPrompt}
              className="mx-auto mt-7 flex max-w-2xl items-center gap-2 rounded-full bg-white p-1.5 shadow-2xl ring-1 ring-white/20 transition focus-within:ring-2 focus-within:ring-brand-accent"
            >
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-cream text-ink">
                <Search className="h-4 w-4" />
              </span>
              <input
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder="Ask Genie: “spicy veg under ₹300, arrives in 30 min”"
                className="min-w-0 flex-1 bg-transparent px-1 text-sm text-ink placeholder:text-ink-muted outline-none"
              />
              <button
                type="submit"
                className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-brand-accent px-5 py-2.5 text-sm font-bold text-ink transition hover:bg-brand-accent-dark"
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Ask Genie</span>
              </button>
            </form>

            {/* Quick prompt chips */}
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              {SAMPLE_PROMPTS.map((s) => (
                <Link
                  key={s}
                  href={`/chat?q=${encodeURIComponent(s)}`}
                  className="rounded-full border border-white/15 bg-white/5 px-3.5 py-1.5 text-xs font-medium text-white/85 transition hover:border-brand-accent hover:bg-brand-accent hover:text-ink"
                >
                  {s}
                </Link>
              ))}
            </div>

            {/* Compact stats */}
            <div className="mt-8 flex flex-wrap items-center justify-center gap-6 text-xs text-white/70">
              <span>
                <strong className="font-bold text-white">{meta?.total_restaurants || 120}</strong>{" "}
                kitchens
              </span>
              <span className="text-white/25">•</span>
              <span>
                <strong className="font-bold text-white">3,000</strong> verified dishes
              </span>
              <span className="text-white/25">•</span>
              <span className="inline-flex items-center gap-1">
                <Lock className="h-3.5 w-3.5 text-brand-accent" />
                <strong className="font-bold text-brand-accent">100%</strong> safe guardrails
              </span>
            </div>
          </motion.div>
        </div>
      </section>

      {/* What's on your mind? — Horizontal scrollable Swiggy-style category strip */}
      <section className="mx-auto max-w-7xl px-4 pt-10 sm:px-6 lg:px-8">
        <div className="flex items-end justify-between">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-gold-dark">
              What&apos;s on your mind?
            </p>
            <h2 className="mt-0.5 text-xl font-bold tracking-tight text-ink sm:text-2xl">
              Explore by cuisine
            </h2>
          </div>
          <Link
            href="/restaurants"
            className="inline-flex items-center gap-1 text-xs font-bold text-ink hover:text-gold-dark sm:text-sm"
          >
            See all <ArrowRight className="h-4 w-4" />
          </Link>
        </div>

        <div className="mt-5 flex gap-4 overflow-x-auto pb-3 snap-x">
          {CUISINES.map((c) => (
            <Link
              key={c}
              href={`/restaurants?cuisine=${encodeURIComponent(c)}`}
              className="group flex w-24 shrink-0 snap-start flex-col items-center text-center sm:w-28"
            >
              <div className="h-20 w-20 overflow-hidden rounded-full border-2 border-line bg-white p-1 shadow-soft transition duration-200 group-hover:scale-105 group-hover:border-brand-accent sm:h-24 sm:w-24">
                <img
                  src={getCuisineImage(c)}
                  alt={`${c} dishes`}
                  loading="lazy"
                  decoding="async"
                  className="h-full w-full rounded-full object-cover"
                />
              </div>
              <span className="mt-2 line-clamp-1 text-xs font-semibold text-ink group-hover:text-gold-dark">
                {c}
              </span>
            </Link>
          ))}
        </div>
      </section>

      {/* Live Promotional Offer Banners (real coupons from backend) */}
      {offers.length > 0 && (
        <section className="mx-auto max-w-7xl px-4 pt-8 sm:px-6 lg:px-8">
          <div className="flex items-end justify-between">
            <div className="flex items-center gap-2">
              <Tag className="h-4 w-4 text-gold-dark" />
              <h2 className="text-lg font-bold tracking-tight text-ink sm:text-xl">
                Deals &amp; offers for you
              </h2>
            </div>
            <Link
              href="/offers"
              className="inline-flex items-center gap-1 text-xs font-bold text-ink hover:text-gold-dark"
            >
              All offers <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {offers.map((c) => (
              <div
                key={c.coupon_id}
                className="flex flex-col justify-between rounded-2xl border border-line bg-white p-4 shadow-soft transition hover:border-brand-accent"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="rounded-full bg-brand px-2.5 py-0.5 font-mono text-[11px] font-bold text-brand-accent">
                      {c.code}
                    </span>
                    <button
                      type="button"
                      onClick={() => copyOfferCode(c.code)}
                      className="inline-flex items-center gap-1 text-[10px] font-semibold text-ink-muted hover:text-ink"
                    >
                      <Copy className="h-3 w-3" /> Copy
                    </button>
                  </div>
                  <p className="mt-2.5 text-sm font-bold text-ink">{c.description}</p>
                </div>
                <p className="mt-2 text-[11px] text-ink-muted">
                  Min order ₹{c.minimum_order_amount}
                </p>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Order Again (Real Order History Only) */}
      {user && (
        <section className="mx-auto max-w-7xl px-4 pt-10 sm:px-6 lg:px-8">
          <OrderAgainPanel redirectToCart />
        </section>
      )}

      {/* Quick Delivery Strip */}
      {quickDeliveryRests.length > 0 && (
        <section className="mx-auto max-w-7xl px-4 pt-12 sm:px-6 lg:px-8">
          <div className="flex items-end justify-between">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-gold-dark">
                Fastest to your door
              </p>
              <h2 className="mt-0.5 text-xl font-bold tracking-tight text-ink sm:text-2xl">
                Quick delivery
              </h2>
            </div>
            <Link
              href="/restaurants"
              className="inline-flex items-center gap-1 text-xs font-bold text-ink hover:text-gold-dark"
            >
              View all <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
          <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {quickDeliveryRests.map((r) => (
              <Link
                key={r.id}
                href={`/restaurants/${r.id}`}
                className="group overflow-hidden rounded-2xl border border-line bg-white shadow-soft transition hover:-translate-y-0.5 hover:border-brand-accent hover:shadow-card"
              >
                <RestaurantIdentityBanner restaurant={r} heightClass="h-40" />
                <div className="p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="truncate text-sm font-bold text-ink group-hover:text-gold-dark">
                      {r.name}
                    </h3>
                    <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-brand px-2 py-0.5 text-[11px] font-bold text-brand-accent">
                      <Star className="h-3 w-3 fill-brand-accent" />
                      {(r.customer_rating ?? r.rating).toFixed(1)}
                    </span>
                  </div>
                  <p className="mt-0.5 truncate text-xs text-ink-muted">
                    {r.cuisine} · {"₹".repeat(r.price_band)}
                  </p>
                  <p className="mt-2 inline-flex items-center gap-1 rounded-full bg-brand-accent-soft px-2.5 py-0.5 text-[11px] font-bold text-ink">
                    <Clock className="h-3 w-3 text-gold-dark" />~{r.eta_minutes} min
                  </p>
                </div>
              </Link>
            ))}
          </div>
        </section>
      )}

      {/* Top Restaurants / Recommended for You */}
      <section className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-gold-dark">
              {recRestsPersonalized
                ? "Personalized from your history & likes"
                : "Ranked by rating, budget & ETA"}
            </p>
            <h2 className="mt-0.5 text-2xl font-bold tracking-tight text-ink sm:text-3xl">
              Top restaurants near you
            </h2>
          </div>
          <Link
            href="/restaurants"
            className="inline-flex items-center gap-1 text-sm font-bold text-ink hover:text-gold-dark"
          >
            View all {meta?.total_restaurants || 120} <ArrowRight className="h-4 w-4" />
          </Link>
        </div>

        {loading ? (
          <div className="mt-6 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="h-72 animate-pulse rounded-3xl border border-line bg-white" />
            ))}
          </div>
        ) : (
          <div className="mt-6 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {recRests.slice(0, 6).map((r) => (
              <Link
                key={r.id}
                href={`/restaurants/${r.id}`}
                onClick={() => user && api.recordView("restaurant", r.id).catch(() => {})}
                className="group overflow-hidden rounded-3xl border border-line bg-white shadow-soft transition duration-300 hover:-translate-y-0.5 hover:border-brand-accent hover:shadow-card"
              >
                <RestaurantIdentityBanner restaurant={r} heightClass="h-[196px]" />
                <div className="p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="truncate text-base font-bold text-ink group-hover:text-gold-dark">
                        {r.name}
                      </h3>
                      <p className="mt-0.5 text-xs text-ink-muted">
                        {r.cuisine} · {r.city} · {"₹".repeat(r.price_band)}
                      </p>
                    </div>
                    <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-brand px-2.5 py-0.5 text-xs font-bold text-brand-accent">
                      <Star className="h-3 w-3 fill-brand-accent" />
                      {(r.customer_rating ?? r.rating).toFixed(1)}
                      {typeof r.review_count === "number" && (
                        <span className="font-normal text-white/75">({r.review_count})</span>
                      )}
                    </span>
                  </div>
                  {r.reasons && r.reasons.length > 0 && (
                    <p className="mt-2.5 flex items-center gap-1.5 rounded-xl bg-brand-accent-soft px-2.5 py-1.5 text-[11px] font-medium text-ink">
                      <Sparkles className="h-3 w-3 shrink-0 text-gold-dark" />
                      <span className="truncate">{r.reasons[0]}</span>
                    </p>
                  )}
                  <div className="mt-3 flex items-center justify-between border-t border-line pt-2.5 text-xs text-ink-muted">
                    <span className="inline-flex items-center gap-1 font-semibold text-ink">
                      <Clock className="h-3.5 w-3.5 text-gold-dark" />
                      {r.eta_minutes ? `~${r.eta_minutes} min` : r.open_hours}
                    </span>
                    <span className="font-mono text-[10px]">{r.id}</span>
                  </div>
                </div>
              </Link>
            ))}
          </div>
        )}
      </section>

      {/* Prominent Genie AI Promotion Banner */}
      <section className="mx-auto max-w-7xl px-4 pb-12 sm:px-6 lg:px-8">
        <div className="relative overflow-hidden rounded-3xl bg-brand px-6 py-8 text-white shadow-card sm:px-10 sm:py-10">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -right-16 -top-16 h-64 w-64 rounded-full bg-brand-accent/20 blur-3xl"
          />
          <div className="relative flex flex-col items-start justify-between gap-6 lg:flex-row lg:items-center">
            <div className="max-w-xl">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-brand-accent/15 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-brand-accent">
                <Sparkles className="h-3.5 w-3.5" />
                Smart Food Assistant
              </span>
              <h2 className="mt-3 text-2xl font-bold tracking-tight sm:text-3xl">
                Not sure what to eat? <span className="text-brand-accent">Ask Genie!</span>
              </h2>
              <p className="mt-2 text-sm text-white/75">
                Tell Genie your budget, spice level, diet, or allergen restrictions — it searches real menus, checks safety, and builds your cart safely.
              </p>
              <div className="mt-4 flex flex-wrap gap-2">
                {SAMPLE_PROMPTS.map((s) => (
                  <Link
                    key={`cta-${s}`}
                    href={`/chat?q=${encodeURIComponent(s)}`}
                    className="rounded-full border border-white/20 bg-white/5 px-3 py-1 text-xs font-medium text-white/90 transition hover:border-brand-accent hover:bg-brand-accent hover:text-ink"
                  >
                    {s}
                  </Link>
                ))}
              </div>
            </div>
            <Link
              href="/chat"
              className="inline-flex shrink-0 items-center gap-2 rounded-full bg-brand-accent px-6 py-3 text-sm font-bold text-ink shadow-sm transition hover:bg-brand-accent-dark"
            >
              <Sparkles className="h-4 w-4" />
              Open Genie Chat
              <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        </div>
      </section>

      {/* Genie's Food Picks */}
      <section className="mx-auto max-w-7xl px-4 pb-12 sm:px-6 lg:px-8">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-gold-dark">
              Verified safe for {user ? `${user.diet} profile` : "vegetarian default"}
            </p>
            <h2 className="mt-0.5 text-2xl font-bold tracking-tight text-ink sm:text-3xl">
              Genie&apos;s Food Picks
            </h2>
          </div>
          <Link
            href="/chat"
            className="inline-flex items-center gap-1.5 rounded-full bg-brand-accent px-4 py-1.5 text-xs font-bold text-ink transition hover:bg-brand-accent-dark"
          >
            <Sparkles className="h-3.5 w-3.5" /> Ask Genie for more
          </Link>
        </div>

        {loading ? (
          <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="h-72 animate-pulse rounded-2xl border border-line bg-white" />
            ))}
          </div>
        ) : (
          <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {geniePicks.map((d) => (
              <RecommendationDishCard
                key={d.id}
                dish={d}
                onAdd={addDishToCart}
                onFeedback={handleFeedback}
                onSimilar={openSimilar}
              />
            ))}
          </div>
        )}
      </section>

      {/* Trending Dishes */}
      {trendingDishes.items.length > 0 && (
        <section className="mx-auto max-w-7xl px-4 pb-12 sm:px-6 lg:px-8">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-gold-dark">
              {trendingDishes.label}
            </p>
            <h2 className="mt-0.5 text-2xl font-bold tracking-tight text-ink">Trending Dishes</h2>
          </div>
          <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {trendingDishes.items.map((d) => (
              <RecommendationDishCard
                key={d.id}
                dish={d}
                onAdd={addDishToCart}
                onFeedback={handleFeedback}
                onSimilar={openSimilar}
              />
            ))}
          </div>
        </section>
      )}

      {/* Popular Near You */}
      {popularNear.items.length > 0 && (
        <section className="mx-auto max-w-7xl px-4 pb-12 sm:px-6 lg:px-8">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-gold-dark">
              {popularNear.label}
            </p>
            <h2 className="mt-0.5 text-2xl font-bold tracking-tight text-ink">Popular Near You</h2>
          </div>
          <div className="mt-5 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {popularNear.items.map((r) => (
              <Link
                key={r.id}
                href={`/restaurants/${r.id}`}
                className="group overflow-hidden rounded-3xl border border-line bg-white shadow-soft transition hover:border-brand-accent hover:shadow-card"
              >
                <RestaurantIdentityBanner restaurant={r} heightClass="h-[180px]" />
                <div className="flex items-center justify-between gap-2 p-4">
                  <div className="min-w-0">
                    <h3 className="truncate text-sm font-bold text-ink group-hover:text-gold-dark">
                      {r.name}
                    </h3>
                    <p className="text-xs text-ink-muted">
                      {r.cuisine} · {r.city}
                    </p>
                  </div>
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-brand px-2 py-0.5 text-xs font-bold text-brand-accent">
                    <Star className="h-3 w-3 fill-brand-accent" />
                    {(r.customer_rating ?? r.rating).toFixed(1)}
                  </span>
                </div>
              </Link>
            ))}
          </div>
        </section>
      )}

      {/* Real-Activity-Only Sections */}
      {freqOrdered.length > 0 && (
        <section className="mx-auto max-w-7xl px-4 pb-12 sm:px-6 lg:px-8">
          <h2 className="text-2xl font-bold tracking-tight text-ink">Frequently Ordered</h2>
          <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {freqOrdered.map((d) => (
              <RecommendationDishCard
                key={d.id}
                dish={d}
                onAdd={addDishToCart}
                onSimilar={openSimilar}
              />
            ))}
          </div>
        </section>
      )}

      {recentlyViewed.length > 0 && (
        <section className="mx-auto max-w-7xl px-4 pb-12 sm:px-6 lg:px-8">
          <h2 className="text-2xl font-bold tracking-tight text-ink">Recently Viewed</h2>
          <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {recentlyViewed.map((d) => (
              <RecommendationDishCard
                key={d.id}
                dish={d}
                onAdd={addDishToCart}
                onSimilar={openSimilar}
              />
            ))}
          </div>
        </section>
      )}

      {similarFavs.length > 0 && (
        <section className="mx-auto max-w-7xl px-4 pb-14 sm:px-6 lg:px-8">
          <h2 className="text-2xl font-bold tracking-tight text-ink">
            Similar to Your Favourites
          </h2>
          <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {similarFavs.map((d) => (
              <RecommendationDishCard
                key={d.id}
                dish={d}
                onAdd={addDishToCart}
                onFeedback={handleFeedback}
              />
            ))}
          </div>
        </section>
      )}

      {/* How It Works */}
      <section id="how-it-works" className="border-t border-line bg-white">
        <div className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8">
          <div className="max-w-xl">
            <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-gold-dark">
              BUILT FOR SAFETY &amp; SPEED
            </p>
            <h2 className="mt-1.5 text-2xl font-bold uppercase tracking-tight text-ink sm:text-3xl">
              HOW TWIGGY GENIE WORKS
            </h2>
          </div>
          <div className="mt-8 grid grid-cols-1 gap-5 md:grid-cols-3">
            {STEPS.map((s) => {
              const Icon = s.icon;
              return (
                <div
                  key={s.num}
                  className="rounded-3xl border border-line bg-cream p-6 transition hover:-translate-y-0.5 hover:border-brand-accent/70 hover:shadow-card"
                >
                  <div className="flex items-center justify-between">
                    <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-brand text-brand-accent shadow-sm">
                      <Icon className="h-5 w-5" />
                    </span>
                    <span className="text-3xl font-bold tracking-tight text-brand-accent">
                      {s.num}
                    </span>
                  </div>
                  <h3 className="mt-6 text-lg font-bold text-ink">{s.title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-ink-muted">{s.desc}</p>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Swiggy-Inspired Light Grey Footer */}
      <footer className="border-t border-line bg-cream text-ink">
        <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8">
          <div className="grid grid-cols-2 gap-8 md:grid-cols-3 lg:grid-cols-6">
            {/* Brand column */}
            <div className="col-span-2 md:col-span-3 lg:col-span-1">
              <div className="flex items-center gap-2.5">
                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand text-brand-accent shadow-sm">
                  <Sparkles className="h-5 w-5" />
                </span>
                <span className="flex flex-col leading-none">
                  <span className="text-[17px] font-bold tracking-tight text-ink">
                    twiggy<span className="text-brand-accent">.</span>
                  </span>
                  <span className="text-[10px] font-semibold uppercase tracking-[0.18em] text-gold-dark">
                    genie
                  </span>
                </span>
              </div>
              <p className="mt-3 text-xs leading-relaxed text-ink-muted">
                © 2026 Twiggy Genie. All rights reserved.
              </p>
            </div>

            {/* Company */}
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-ink">Company</h3>
              <ul className="mt-3 space-y-2 text-xs text-ink-muted">
                <li><a href="#how-it-works" className="hover:text-ink">About Us</a></li>
                <li><Link href="/support" className="hover:text-ink">Careers</Link></li>
                <li><Link href="/support" className="hover:text-ink">Our Team</Link></li>
              </ul>
            </div>

            {/* Contact Us */}
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-ink">Contact Us</h3>
              <ul className="mt-3 space-y-2 text-xs text-ink-muted">
                <li><Link href="/support" className="hover:text-ink">Help &amp; Support</Link></li>
                <li><Link href="/admin/login" className="hover:text-ink">Partner With Us</Link></li>
                <li><Link href="/offers" className="hover:text-ink">Offers &amp; Rewards</Link></li>
              </ul>
            </div>

            {/* Available In */}
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-ink">Available In</h3>
              <ul className="mt-3 space-y-2 text-xs text-ink-muted">
                {["Bengaluru", "Chennai", "Hyderabad", "Delhi", "Mumbai", "Pune"].map((city) => (
                  <li key={city}>
                    <Link
                      href={`/restaurants?city=${encodeURIComponent(city)}`}
                      className="hover:text-ink"
                    >
                      {city}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>

            {/* Legal */}
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-ink">Legal</h3>
              <ul className="mt-3 space-y-2 text-xs text-ink-muted">
                <li><Link href="/support" className="hover:text-ink">Terms &amp; Conditions</Link></li>
                <li><Link href="/support" className="hover:text-ink">Privacy Policy</Link></li>
                <li><Link href="/preferences" className="hover:text-ink">Cookie Policy</Link></li>
              </ul>
            </div>

            {/* Social Links */}
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-ink">Social Links</h3>
              <div className="mt-3 flex flex-wrap gap-2">
                {["LinkedIn", "Instagram", "Facebook", "X"].map((label) => (
                  <span
                    key={label}
                    aria-label={label}
                    className="inline-flex h-8 items-center rounded-full border border-line bg-white px-2.5 text-[11px] font-semibold text-ink-charcoal transition hover:border-brand-accent hover:text-gold-dark"
                  >
                    {label}
                  </span>
                ))}
              </div>
            </div>
          </div>

          <hr className="my-8 border-line" />

          <div className="flex flex-col items-start justify-between gap-2 text-xs text-ink-muted sm:flex-row sm:items-center">
            <p className="font-medium text-ink">
              Your cravings. Your Genie. — Safe, fast food delivery.
            </p>
            <div className="flex flex-wrap gap-4">
              <Link href="/restaurants" className="hover:text-ink">Explore</Link>
              <Link href="/chat" className="hover:text-ink">Ask Genie</Link>
              <Link href="/orders" className="hover:text-ink">Orders</Link>
              <Link href="/profile" className="hover:text-ink">Account</Link>
            </div>
          </div>
        </div>
      </footer>

      {/* Similar Dishes Modal */}
      {similarModal && (
        <div className="fixed inset-0 z-[1090] flex items-center justify-center bg-black/55 p-4 backdrop-blur-sm">
          <div className="flex max-h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-3xl bg-cream shadow-2xl">
            <div className="flex items-center justify-between border-b border-line bg-white px-6 py-4">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-widest text-gold-dark">
                  Similar Picks
                </p>
                <h3 className="text-lg font-bold text-ink">Similar to {similarModal.title}</h3>
              </div>
              <button
                onClick={() => setSimilarModal(null)}
                className="flex h-9 w-9 items-center justify-center rounded-full border border-line bg-cream hover:border-brand-accent"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-6">
              {similarModal.loading ? (
                <div className="py-12 text-center text-sm text-ink-muted">
                  Finding similar safe dishes...
                </div>
              ) : similarModal.items.length === 0 ? (
                <div className="py-12 text-center text-sm text-ink-muted">
                  No similar safe dishes found in your city.
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {similarModal.items.map((d) => (
                    <RecommendationDishCard
                      key={d.id}
                      dish={d}
                      onAdd={addDishToCart}
                      onFeedback={handleFeedback}
                    />
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
