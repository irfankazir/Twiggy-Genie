"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  Search,
  ShieldAlert,
  X,
  Leaf,
  ShoppingBag,
  Sparkles,
  Star,
} from "lucide-react";
import { Navbar } from "@/components/Navbar";
import { DishCard } from "@/components/DishCard";
import { CartPanel } from "@/components/CartPanel";
import { RestaurantIdentityBanner } from "@/components/RestaurantIdentityBanner";
import { useApp } from "@/components/AppProvider";
import { api } from "@/lib/api";
import type { MenuResponse, Restaurant } from "@/types";
import { CITIES, CUISINES, cn } from "@/lib/utils";

function RestaurantsInner() {
  const params = useSearchParams();
  const { user, cart, addDishToCart } = useApp();

  const [city, setCity] = useState<string>("");
  const [cuisine, setCuisine] = useState<string>("");
  const [query, setQuery] = useState<string>("");
  const [minRating, setMinRating] = useState<number>(0);
  const [openOnly, setOpenOnly] = useState<boolean>(false);

  const [restaurants, setRestaurants] = useState<Restaurant[]>([]);
  const [loading, setLoading] = useState(true);

  const [selectedMenu, setSelectedMenu] = useState<MenuResponse | null>(null);
  const [menuLoading, setMenuLoading] = useState(false);
  const [jainOnly, setJainOnly] = useState(false);
  const [maxPrice, setMaxPrice] = useState<string>("");
  const [cartDrawer, setCartDrawer] = useState(false);

  useEffect(() => {
    const c = params?.get("cuisine");
    if (c) setCuisine(c);
    const id = params?.get("id");
    if (id) openMenu(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    api
      .restaurants({
        city: city || undefined,
        cuisine: cuisine || undefined,
        query: query || undefined,
        min_rating: minRating > 0 ? minRating : undefined,
        include_closed: !openOnly,
        limit: 120,
      })
      .then((res) => {
        if (!cancelled) setRestaurants(res);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [city, cuisine, query, minRating, openOnly, user?.diet]);

  const openMenu = async (id: string, opts?: { jain?: boolean; maxP?: string }) => {
    setMenuLoading(true);
    try {
      const useJain = opts?.jain ?? jainOnly;
      const useMax = opts?.maxP ?? maxPrice;
      const res = await api.menu(id, {
        jain_only: useJain || undefined,
        max_price: useMax ? Number(useMax) : undefined,
      });
      setSelectedMenu(res);
    } finally {
      setMenuLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-cream">
      <Navbar />

      <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-brand">
              120 kitchens · 3,000 dishes
            </p>
            <h1 className="mt-1 text-3xl font-bold tracking-tight text-ink">
              Explore restaurants
            </h1>
            {user && (
              <p className="mt-1 text-xs text-ink-muted">
                Safety filter active: <strong>{user.diet}</strong>
                {user.allergens.length ? ` · excluding ${user.allergens.join(", ")}` : ""}
              </p>
            )}
          </div>

          <button
            onClick={() => setCartDrawer(true)}
            className="inline-flex items-center gap-2 self-start rounded-full bg-brand px-5 py-2.5 text-sm font-semibold text-white shadow-soft hover:bg-brand-dark sm:self-auto"
          >
            <ShoppingBag className="h-4 w-4 text-brand-accent" />
            Cart ({cart.item_count})
          </button>
        </div>

        {/* Filter Bar */}
        <div className="mt-6 space-y-3 rounded-3xl border border-line bg-white p-4 shadow-soft">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
            <div className="relative md:col-span-5">
              <Search className="absolute left-3.5 top-3 h-4 w-4 text-ink-muted" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search restaurant, cuisine, or dish..."
                className="w-full rounded-xl border border-line bg-cream/50 py-2.5 pl-10 pr-3 text-sm outline-none focus:border-brand focus:bg-white"
              />
            </div>

            <select
              value={city}
              onChange={(e) => setCity(e.target.value)}
              className="rounded-xl border border-line bg-cream/50 px-3 py-2.5 text-sm outline-none focus:border-brand md:col-span-3"
            >
              <option value="">All cities</option>
              {CITIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>

            <select
              value={minRating}
              onChange={(e) => setMinRating(Number(e.target.value))}
              className="rounded-xl border border-line bg-cream/50 px-3 py-2.5 text-sm outline-none focus:border-brand md:col-span-2"
            >
              <option value={0}>Any rating</option>
              <option value={4.5}>4.5+ stars</option>
              <option value={4.0}>4.0+ stars</option>
              <option value={3.5}>3.5+ stars</option>
            </select>

            <button
              onClick={() => setOpenOnly((v) => !v)}
              className={cn(
                "rounded-xl border px-3 py-2.5 text-xs font-semibold transition md:col-span-2",
                openOnly
                  ? "border-brand bg-brand text-white"
                  : "border-line bg-cream/50 text-ink hover:border-brand/40"
              )}
            >
              {openOnly ? "Open only ✓" : "Include closed"}
            </button>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              onClick={() => setCuisine("")}
              className={cn(
                "rounded-full border px-3.5 py-1 text-xs font-medium transition",
                !cuisine
                  ? "border-brand bg-brand text-white"
                  : "border-line bg-cream/50 text-ink-muted hover:border-brand/40"
              )}
            >
              All cuisines
            </button>
            {CUISINES.map((c) => (
              <button
                key={c}
                onClick={() => setCuisine(c === cuisine ? "" : c)}
                className={cn(
                  "rounded-full border px-3.5 py-1 text-xs font-medium transition",
                  cuisine === c
                    ? "border-brand bg-brand text-white"
                    : "border-line bg-cream/50 text-ink-muted hover:border-brand/40"
                )}
              >
                {c}
              </button>
            ))}
          </div>
        </div>

        {/* Restaurant Grid */}
        {loading ? (
          <div className="mt-8 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="h-64 animate-pulse rounded-3xl border border-line bg-white" />
            ))}
          </div>
        ) : restaurants.length === 0 ? (
          <div className="mt-10 rounded-3xl border border-line bg-white p-12 text-center">
            <Sparkles className="mx-auto h-8 w-8 text-brand" />
            <h3 className="mt-3 text-base font-bold text-ink">No matching restaurants</h3>
            <p className="mt-1 text-sm text-ink-muted">
              Try clearing your filters or changing city.
            </p>
          </div>
        ) : (
          <div className="mt-7 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {restaurants.map((r) => (
              <div
                key={r.id}
                onClick={() => openMenu(r.id)}
                className="group cursor-pointer overflow-hidden rounded-3xl border border-line bg-white shadow-soft transition hover:-translate-y-0.5 hover:border-brand-accent hover:shadow-card"
              >
                <RestaurantIdentityBanner restaurant={r} heightClass="h-[192px]" />

                <div className="p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="truncate text-base font-bold text-ink">{r.name}</h3>
                      <p className="text-xs text-ink-muted">
                        {r.cuisine} · {r.city} · {"₹".repeat(r.price_band)}
                      </p>
                    </div>
                    <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-brand px-2.5 py-0.5 text-xs font-bold text-brand-accent">
                      <Star className="h-3 w-3 fill-brand-accent text-brand-accent" />
                      {(r.customer_rating ?? r.rating).toFixed(1)}
                      <span className="font-normal text-white/75">({r.review_count ?? 0})</span>
                    </span>
                  </div>

                  <p className="mt-2 line-clamp-2 text-xs text-ink-muted">{r.description}</p>

                  {r.description_flagged && (
                    <div className="mt-2 inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[10px] font-semibold text-amber-800">
                      <ShieldAlert className="h-3 w-3" />
                      Prompt injection neutralized
                    </div>
                  )}

                  {r.matching_dish_count !== null && r.matching_dish_count !== undefined && (
                    <div className="mt-2.5 flex items-center justify-between text-[11px]">
                      <span className="font-medium text-brand">
                        {r.matching_dish_count} safe dish(es)
                      </span>
                      <Link
                        href={`/restaurants/${r.id}`}
                        onClick={(e) => e.stopPropagation()}
                        className="font-semibold text-ink-muted underline-offset-2 hover:text-brand hover:underline"
                      >
                        Full page →
                      </Link>
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </main>

      {/* Menu Modal */}
      {(selectedMenu || menuLoading) && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm">
          <div className="relative flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-3xl bg-cream shadow-card">
            <div className="flex items-center justify-between border-b border-line bg-white px-6 py-4">
              <div>
                <h2 className="text-lg font-bold text-ink">
                  {selectedMenu?.restaurant.name || "Loading menu..."}
                </h2>
                {selectedMenu && (
                  <p className="text-xs text-ink-muted">
                    {selectedMenu.restaurant.cuisine} · {selectedMenu.restaurant.city} ·{" "}
                    {selectedMenu.dishes.length} safe dish(es) shown
                    {selectedMenu.filtered_out_count > 0
                      ? ` (${selectedMenu.filtered_out_count} hidden for your safety profile)`
                      : ""}
                  </p>
                )}
              </div>
              <button
                onClick={() => setSelectedMenu(null)}
                className="flex h-9 w-9 items-center justify-center rounded-full border border-line bg-cream text-ink hover:bg-line"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {selectedMenu && (
              <div className="flex flex-wrap items-center gap-3 border-b border-line bg-white/70 px-6 py-3">
                <button
                  onClick={() => {
                    const next = !jainOnly;
                    setJainOnly(next);
                    openMenu(selectedMenu.restaurant.id, { jain: next });
                  }}
                  className={cn(
                    "inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs font-semibold transition",
                    jainOnly
                      ? "border-brand bg-brand text-white"
                      : "border-line bg-white text-ink-muted"
                  )}
                >
                  <Leaf className="h-3 w-3" />
                  Jain friendly
                </button>
                <input
                  type="number"
                  placeholder="Max price (₹)"
                  value={maxPrice}
                  onChange={(e) => {
                    setMaxPrice(e.target.value);
                    openMenu(selectedMenu.restaurant.id, { maxP: e.target.value });
                  }}
                  className="w-36 rounded-full border border-line bg-white px-3 py-1 text-xs outline-none focus:border-brand"
                />
                {!selectedMenu.restaurant.is_open && (
                  <span className="rounded-full bg-red-50 px-3 py-1 text-xs font-semibold text-red-700 border border-red-200">
                    Restaurant Closed — ordering disabled
                  </span>
                )}
              </div>
            )}

            <div className="flex-1 overflow-y-auto p-6">
              {menuLoading ? (
                <div className="py-12 text-center text-sm text-ink-muted">Loading dishes...</div>
              ) : selectedMenu && selectedMenu.dishes.length > 0 ? (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {selectedMenu.dishes.map((d) => (
                    <DishCard
                      key={d.id}
                      dish={d}
                      cuisine={selectedMenu.restaurant.cuisine}
                      onAdd={addDishToCart}
                    />
                  ))}
                </div>
              ) : (
                <div className="py-12 text-center text-sm text-ink-muted">
                  No dishes match your active filters and safety profile.
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Slide-over Cart Drawer */}
      {cartDrawer && (
        <div
          className="fixed inset-0 z-[1090] flex justify-end"
          role="dialog"
          aria-modal="true"
          aria-label="Live cart drawer"
        >
          <div className="fixed inset-0 bg-black/40 backdrop-blur-[2px]" onClick={() => setCartDrawer(false)} />
          <aside className="relative z-[1100] h-full w-[380px] max-w-[92vw] border-l border-line bg-white shadow-2xl">
            <CartPanel onClose={() => setCartDrawer(false)} />
          </aside>
        </div>
      )}
    </div>
  );
}

export default function RestaurantsPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-cream flex items-center justify-center text-sm text-ink-muted">
          Loading restaurants...
        </div>
      }
    >
      <RestaurantsInner />
    </Suspense>
  );
}
