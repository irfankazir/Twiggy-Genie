"use client";

import { use, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  Clock,
  Leaf,
  MapPin,
  Search,
  ShieldAlert,
  ShoppingBag,
  Sparkles,
  Star,
} from "lucide-react";
import { Navbar } from "@/components/Navbar";
import { DishCard } from "@/components/DishCard";
import { CartPanel } from "@/components/CartPanel";
import { RestaurantIdentityBanner } from "@/components/RestaurantIdentityBanner";
import { ReviewsSection } from "@/components/ReviewsSection";
import { DeliveryMap } from "@/components/DeliveryMap";
import { useApp } from "@/components/AppProvider";
import { api } from "@/lib/api";
import type { MenuResponse } from "@/types";
import { cn } from "@/lib/utils";

interface RoutePreview {
  restaurant: { id: string; name: string; city: string; lat: number; lng: number; directions_url: string };
  destination: { label: string; lat: number; lng: number };
  distance_km: number;
  travel_minutes: number;
  route_source: string;
  polyline: [number, number][];
  notice?: string | null;
}

export default function RestaurantDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = use(params);
  const { user, cart, addDishToCart } = useApp();

  const [menu, setMenu] = useState<MenuResponse | null>(null);
  const [routeData, setRouteData] = useState<RoutePreview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [search, setSearch] = useState("");
  const [jainOnly, setJainOnly] = useState(false);
  const [vegOnly, setVegOnly] = useState(false);
  const [maxPrice, setMaxPrice] = useState("");
  const [cartDrawer, setCartDrawer] = useState(false); // Closed by default

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    api
      .menu(id, {
        jain_only: jainOnly || undefined,
        veg_type: vegOnly ? "veg" : undefined,
        max_price: maxPrice ? Number(maxPrice) : undefined,
      })
      .then((res) => {
        if (!cancelled) setMenu(res);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          const e = err as { message?: string };
          setError(e.message || "Could not load restaurant menu.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [id, jainOnly, vegOnly, maxPrice, user?.diet]);

  // Fetch real route ONLY when authenticated user has a verified delivery address/coords
  useEffect(() => {
    if (!menu || !user || !user.address || !Number.isFinite(user.lat) || !Number.isFinite(user.lng)) {
      setRouteData(null);
      return;
    }
    let cancelled = false;
    api
      .getRoute(menu.restaurant.id, user.lat, user.lng)
      .then((r) => {
        if (!cancelled) setRouteData(r);
      })
      .catch(() => {
        if (!cancelled) setRouteData(null);
      });
    return () => {
      cancelled = true;
    };
  }, [menu?.restaurant.id, user?.lat, user?.lng, user?.address]);

  // Escape closes cart drawer
  useEffect(() => {
    if (!cartDrawer) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setCartDrawer(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [cartDrawer]);

  const filteredDishes = useMemo(() => {
    if (!menu) return [];
    const needle = search.trim().toLowerCase();
    if (!needle) return menu.dishes;
    return menu.dishes.filter((d) => d.name.toLowerCase().includes(needle));
  }, [menu, search]);

  return (
    <div className="min-h-screen bg-cream">
      <Navbar />

      <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
        <div className="mb-5 flex items-center justify-between gap-4">
          <Link
            href="/restaurants"
            className="inline-flex items-center gap-1.5 text-sm font-medium text-ink-muted transition hover:text-brand"
          >
            <ArrowLeft className="h-4 w-4" />
            Back to restaurants
          </Link>
          <button
            onClick={() => setCartDrawer(true)}
            className="inline-flex items-center gap-2 rounded-full bg-brand px-4 py-2 text-xs font-semibold text-white shadow-soft transition hover:bg-brand-dark"
          >
            <ShoppingBag className="h-4 w-4 text-brand-accent" />
            Cart ({cart.item_count})
          </button>
        </div>

        {loading && !menu ? (
          <div className="space-y-5">
            <div className="h-60 animate-pulse rounded-3xl border border-line bg-white" />
            <div className="h-[270px] animate-pulse rounded-3xl border border-line bg-white" />
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="h-64 animate-pulse rounded-2xl border border-line bg-white" />
              ))}
            </div>
          </div>
        ) : error ? (
          <div className="rounded-3xl border border-red-200 bg-red-50 p-10 text-center text-sm text-red-800">
            {error}
          </div>
        ) : menu ? (
          <>
            {/* Balanced Two-Column Restaurant Header */}
            <div className="overflow-hidden rounded-3xl border border-line bg-white shadow-card">
              <div className="grid grid-cols-1 lg:grid-cols-12">
                <div className="lg:col-span-5">
                  <RestaurantIdentityBanner
                    restaurant={menu.restaurant}
                    heightClass="h-[210px] lg:h-full"
                  />
                </div>
                <div className="flex flex-col justify-between p-6 lg:col-span-7">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-full bg-brand-accent-soft px-3 py-1 text-[11px] font-bold text-brand">
                        {menu.restaurant.cuisine}
                      </span>
                      <span
                        className={cn(
                          "rounded-full px-3 py-1 text-[11px] font-semibold",
                          menu.restaurant.is_open
                            ? "border border-emerald-200 bg-emerald-50 text-emerald-800"
                            : "border border-red-200 bg-red-50 text-red-700"
                        )}
                      >
                        {menu.restaurant.is_open ? "Open now" : "Currently closed"}
                      </span>
                      <span className="rounded-full border border-line bg-cream px-2.5 py-1 font-mono text-[10px] font-medium text-ink-muted">
                        ID: {menu.restaurant.id}
                      </span>
                    </div>

                    <h1 className="mt-3 text-2xl font-bold tracking-tight text-ink sm:text-3xl">
                      {menu.restaurant.name}
                    </h1>
                    <p className="mt-2 text-sm text-ink-muted">{menu.restaurant.description}</p>

                    {menu.restaurant.description_flagged && (
                      <div className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-800">
                        <ShieldAlert className="h-3.5 w-3.5" />
                        Untrusted instruction-like content neutralized
                      </div>
                    )}
                  </div>

                  <div className="mt-5 grid grid-cols-2 gap-3 border-t border-line pt-4 text-xs sm:grid-cols-4">
                    <div>
                      <p className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                        Rating
                      </p>
                      <p className="mt-0.5 inline-flex items-center gap-1 font-bold text-ink">
                        <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" />
                        {menu.restaurant.rating.toFixed(1)}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                        Delivery ETA
                      </p>
                      <p className="mt-0.5 inline-flex items-center gap-1 font-bold text-brand">
                        <Clock className="h-3.5 w-3.5" />
                        {routeData
                          ? `~${routeData.travel_minutes + 15} min`
                          : menu.restaurant.eta_minutes
                          ? `~${menu.restaurant.eta_minutes} min`
                          : "—"}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                        Price range
                      </p>
                      <p className="mt-0.5 font-bold text-ink">
                        {"₹".repeat(menu.restaurant.price_band)}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                        Address & hours
                      </p>
                      <p className="mt-0.5 flex items-center gap-1 truncate font-medium text-ink">
                        <MapPin className="h-3 w-3 shrink-0 text-brand" />
                        {menu.restaurant.city} · {menu.restaurant.open_hours}
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Constrained Map & Delivery Route Section (250-300px height, isolated z-index) */}
            <section className="mt-6">
              {!user && (
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-line bg-white px-4 py-2.5 text-xs text-ink-muted">
                  <span>
                    Sign in and select a delivery address to display the live route and ETA from{" "}
                    <strong className="text-ink">{menu.restaurant.name}</strong>.
                  </span>
                  <Link href="/auth" className="font-semibold text-brand hover:underline">
                    Sign in →
                  </Link>
                </div>
              )}

              {user && !routeData && (
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-900">
                  <span>Select or verify your delivery address to calculate a route.</span>
                  <Link href="/addresses" className="font-semibold underline">
                    Choose address
                  </Link>
                </div>
              )}

              <DeliveryMap
                restaurant={{
                  lat: menu.restaurant.lat,
                  lng: menu.restaurant.lng,
                  label: `${menu.restaurant.name} (${menu.restaurant.city})`,
                }}
                destination={
                  routeData
                    ? {
                        lat: routeData.destination.lat,
                        lng: routeData.destination.lng,
                        label: routeData.destination.label,
                      }
                    : null
                }
                polyline={routeData?.polyline}
                distanceKm={routeData?.distance_km ?? menu.restaurant.distance_km}
                travelMinutes={routeData?.travel_minutes ?? menu.restaurant.travel_minutes}
                routeSource={routeData?.route_source}
                notice={routeData?.notice}
                directionsUrl={routeData?.restaurant.directions_url}
                heightClass="h-[240px] sm:h-[280px]"
              />
            </section>

            {/* Menu Search & Filters */}
            <div className="mt-7 flex flex-wrap items-center gap-3 rounded-2xl border border-line bg-white p-3.5 shadow-soft">
              <div className="relative min-w-[200px] flex-1">
                <Search className="absolute left-3.5 top-2.5 h-4 w-4 text-ink-muted" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search dishes in this menu..."
                  className="w-full rounded-xl border border-line bg-cream/50 py-2 pl-10 pr-3 text-sm outline-none focus:border-brand focus:bg-white"
                />
              </div>
              <button
                onClick={() => setVegOnly((v) => !v)}
                className={cn(
                  "rounded-full border px-3.5 py-2 text-xs font-semibold transition",
                  vegOnly
                    ? "border-emerald-600 bg-emerald-600 text-white"
                    : "border-line bg-cream/50 text-ink hover:border-brand/40"
                )}
              >
                Veg only
              </button>
              <button
                onClick={() => setJainOnly((v) => !v)}
                className={cn(
                  "inline-flex items-center gap-1 rounded-full border px-3.5 py-2 text-xs font-semibold transition",
                  jainOnly
                    ? "border-brand bg-brand text-white"
                    : "border-line bg-cream/50 text-ink hover:border-brand/40"
                )}
              >
                <Leaf className="h-3.5 w-3.5" />
                Jain friendly
              </button>
              <input
                type="number"
                placeholder="Max ₹"
                value={maxPrice}
                onChange={(e) => setMaxPrice(e.target.value)}
                className="w-28 rounded-full border border-line bg-cream/50 px-3.5 py-2 text-xs outline-none focus:border-brand focus:bg-white"
              />
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-xs text-ink-muted">
              <span>
                Showing <strong className="text-ink">{filteredDishes.length}</strong> safe dish(es)
                {menu.filtered_out_count > 0
                  ? ` · ${menu.filtered_out_count} hidden for your ${menu.user_diet} / allergen profile`
                  : ""}
              </span>
              <Link
                href={`/chat?q=${encodeURIComponent(`Recommend safe dishes from ${menu.restaurant.name}`)}`}
                className="inline-flex items-center gap-1 font-semibold text-brand hover:underline"
              >
                <Sparkles className="h-3.5 w-3.5" />
                Ask Genie about this menu
              </Link>
            </div>

            {/* Menu Grid (real verified dish_image_url on every dish) */}
            {filteredDishes.length === 0 ? (
              <div className="mt-6 rounded-3xl border border-line bg-white p-12 text-center text-sm text-ink-muted">
                No dishes match your active filters.
              </div>
            ) : (
              <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {filteredDishes.map((d) => (
                  <DishCard key={d.id} dish={d} onAdd={addDishToCart} />
                ))}
              </div>
            )}

            {/* Verified Customer Reviews & Ratings */}
            <ReviewsSection
              restaurantId={menu.restaurant.id}
              restaurantName={menu.restaurant.name}
            />
          </>
        ) : null}
      </main>

      {/* Slide-over Live Cart Drawer (higher z-index than Leaflet panes/controls) */}
      {cartDrawer && (
        <div
          className="fixed inset-0 z-[1090] flex justify-end"
          role="dialog"
          aria-modal="true"
          aria-label="Live cart drawer"
        >
          <div
            className="fixed inset-0 bg-black/40 backdrop-blur-[2px] transition-opacity"
            onClick={() => setCartDrawer(false)}
          />
          <aside className="relative z-[1100] flex h-full w-[380px] max-w-[92vw] flex-col border-l border-line bg-white shadow-2xl">
            <CartPanel onClose={() => setCartDrawer(false)} />
          </aside>
        </div>
      )}
    </div>
  );
}
