"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  CheckCircle2,
  Heart,
  RotateCcw,
  ShoppingBag,
  Store,
  Trash2,
  Utensils,
  X,
} from "lucide-react";
import { useApp } from "@/components/AppProvider";
import { favouritesApi, reorderApi } from "@/lib/api";
import { cn, formatINR } from "@/lib/utils";

export interface ReorderPreview {
  order_id: string;
  restaurant_id: string;
  restaurant_name: string;
  restaurant_open: boolean;
  eligible_items: {
    dish_id: string;
    dish_name: string;
    quantity: number;
    original_price: number;
    current_price: number;
    price_changed: boolean;
    dish_image_url?: string | null;
  }[];
  blocked_items: {
    dish_id?: string;
    dish_name?: string;
    quantity?: number;
    safety_status?: string;
    reason: string;
  }[];
  price_changed: boolean;
  added_to_cart: boolean;
  alternatives: {
    dish_id: string;
    dish_name: string;
    price: number;
    veg_type: string;
    dish_image_url?: string | null;
  }[];
}

export function ReorderSafetyModal({
  preview,
  busy,
  onClose,
  onConfirm,
}: {
  preview: ReorderPreview | null;
  busy: boolean;
  onClose: () => void;
  onConfirm: () => void;
}) {
  if (!preview) return null;
  const eligibleSubtotal = preview.eligible_items.reduce(
    (sum, it) => sum + it.current_price * it.quantity,
    0
  );

  return (
    <div
      className="fixed inset-0 z-[1200] flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label="Reorder Safety Check"
    >
      <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-3xl border border-line bg-white p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-ink">Reorder Safety Check</h3>
            <p className="text-xs text-ink-muted">
              Order <span className="font-mono">{preview.order_id}</span> · {preview.restaurant_name}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="rounded-full p-1 text-ink-muted hover:bg-cream hover:text-ink"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="mt-2.5 text-[11px] text-ink-muted">
          Reordering only adds eligible items to your cart — you will review and confirm checkout before any order is placed.
        </p>

        {!preview.restaurant_open && (
          <div className="mt-3 rounded-2xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800">
            This restaurant is currently closed and cannot accept reorders right now.
          </div>
        )}

        {preview.price_changed && (
          <div className="mt-3 flex items-center gap-2 rounded-2xl border border-amber-200 bg-amber-50 px-3.5 py-2 text-xs text-amber-900">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            One or more dish prices have changed since your original order. Updated prices are shown below.
          </div>
        )}

        {preview.eligible_items?.length > 0 && (
          <div className="mt-4">
            <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-700">
              Eligible &amp; Safe Items ({preview.eligible_items.length})
            </p>
            <ul className="mt-2 space-y-2">
              {preview.eligible_items.map((it) => (
                <li
                  key={it.dish_id}
                  className="flex items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50/50 px-3 py-2 text-xs"
                >
                  <span className="inline-flex min-w-0 items-center gap-1.5 font-semibold text-ink">
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                    <span className="truncate">
                      {it.quantity}× {it.dish_name}
                    </span>
                  </span>
                  <span className="shrink-0 font-bold text-ink">
                    {it.price_changed && (
                      <span className="mr-1.5 text-[10px] font-normal text-ink-muted line-through">
                        {formatINR(it.original_price)}
                      </span>
                    )}
                    {formatINR(it.current_price)}
                  </span>
                </li>
              ))}
            </ul>
            <div className="mt-2 flex items-center justify-between px-1 text-xs text-ink-muted">
              <span>Updated items subtotal</span>
              <span className="font-bold text-ink">{formatINR(eligibleSubtotal)}</span>
            </div>
          </div>
        )}

        {preview.blocked_items?.length > 0 && (
          <div className="mt-4">
            <p className="text-[11px] font-bold uppercase tracking-wider text-red-700">
              Blocked / Unavailable ({preview.blocked_items.length})
            </p>
            <ul className="mt-2 space-y-2">
              {preview.blocked_items.map((it, idx) => (
                <li
                  key={it.dish_id || idx}
                  className="rounded-xl border border-red-200 bg-red-50/60 px-3 py-2 text-xs text-red-900"
                >
                  <p className="font-semibold">
                    {it.dish_name || "Item"}
                    {it.safety_status && (
                      <span className="ml-2 rounded-full bg-red-100 px-2 py-0.5 text-[10px] font-bold uppercase">
                        {it.safety_status}
                      </span>
                    )}
                  </p>
                  <p className="mt-0.5 text-[11px]">{it.reason}</p>
                </li>
              ))}
            </ul>
          </div>
        )}

        {preview.alternatives?.length > 0 && (
          <div className="mt-4">
            <p className="text-[11px] font-bold uppercase tracking-wider text-brand">
              Safe Alternatives at {preview.restaurant_name}
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              {preview.alternatives.map((a) => (
                <Link
                  key={a.dish_id}
                  href={`/restaurants/${preview.restaurant_id}`}
                  className="rounded-full border border-line bg-cream px-3 py-1 text-[11px] font-semibold text-ink hover:border-brand/40"
                >
                  {a.dish_name} · {formatINR(a.price)}
                </Link>
              ))}
            </div>
          </div>
        )}

        <div className="mt-6 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-full border border-line bg-cream px-4 py-2 text-xs font-semibold text-ink hover:bg-line/60"
          >
            Cancel
          </button>
          {preview.restaurant_open && preview.eligible_items?.length > 0 && (
            <button
              type="button"
              disabled={busy}
              onClick={onConfirm}
              className="inline-flex items-center gap-1.5 rounded-full bg-brand px-5 py-2 text-xs font-semibold text-white hover:bg-brand-dark disabled:opacity-50"
            >
              <ShoppingBag className="h-3.5 w-3.5 text-brand-accent" />
              {busy ? "Adding..." : "Add Eligible Items to Cart"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export function OrderAgainPanel({ redirectToCart = false }: { redirectToCart?: boolean }) {
  const router = useRouter();
  const { user, refreshCart, showToast } = useApp();
  const [data, setData] = useState<{
    has_history: boolean;
    frequently_ordered_dishes: any[];
    favourite_restaurants: any[];
    recent_orders: any[];
  } | null>(null);
  const [preview, setPreview] = useState<ReorderPreview | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!user) return;
    reorderApi.orderAgain().then(setData).catch(() => {});
  }, [user]);

  const startReorder = async (orderId: string) => {
    if (busy) return;
    setBusy(true);
    try {
      const check = await reorderApi.reorder(orderId, true);
      setPreview(check);
    } catch (err: unknown) {
      showToast(
        (err as { message?: string })?.message || "Could not check reorder eligibility.",
        "error"
      );
    } finally {
      setBusy(false);
    }
  };

  const confirmReorder = async () => {
    if (!preview || busy) return;
    setBusy(true);
    try {
      const res = await reorderApi.reorder(preview.order_id, false, true);
      if (res.added_to_cart) {
        await refreshCart();
        showToast("Eligible items added to your cart. Review before checkout.", "success");
        setPreview(null);
        if (redirectToCart) router.push("/checkout");
      } else {
        setPreview(res);
      }
    } catch (err: unknown) {
      showToast((err as { message?: string })?.message || "Reorder failed.", "error");
    } finally {
      setBusy(false);
    }
  };

  if (!user || !data || !data.has_history) return null;

  return (
    <section className="space-y-5">
      <div className="rounded-3xl border border-line bg-white p-5 shadow-soft sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-lg font-bold text-ink">Order Again</h2>
            <p className="text-xs text-ink-muted">
              From your actual order history — dietary safety, stock &amp; current prices are re-checked before adding to cart.
            </p>
          </div>
          {data.recent_orders[0] && (
            <button
              type="button"
              disabled={busy}
              onClick={() => startReorder(data.recent_orders[0].order_id)}
              className="inline-flex items-center gap-1.5 rounded-full bg-brand px-4 py-2 text-xs font-semibold text-white transition hover:bg-brand-dark disabled:opacity-50"
            >
              <RotateCcw className="h-3.5 w-3.5 text-brand-accent" />
              Reorder Last Meal
            </button>
          )}
        </div>

        {data.frequently_ordered_dishes.length > 0 && (
          <div className="mt-4">
            <p className="mb-2 text-[11px] font-bold uppercase tracking-wider text-ink-muted">
              Frequently Ordered Dishes
            </p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {data.frequently_ordered_dishes.map((d) => (
                <Link
                  key={d.dish_id}
                  href={`/restaurants/${d.restaurant_id}`}
                  className="flex items-center gap-3 rounded-2xl border border-line bg-cream/40 p-3 transition hover:border-brand/40"
                >
                  {d.dish_image_url ? (
                    <img
                      src={d.dish_image_url}
                      alt={d.dish_name}
                      loading="lazy"
                      className="h-12 w-12 shrink-0 rounded-xl border border-line object-cover"
                    />
                  ) : (
                    <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-line bg-white text-ink-muted">
                      <Utensils className="h-4 w-4" />
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-bold text-ink">{d.dish_name}</p>
                    <p className="truncate text-[10px] text-ink-muted">{d.restaurant_name}</p>
                    <p className="mt-0.5 text-[11px] font-semibold text-brand">
                      {formatINR(d.current_price)} · {d.times_ordered}× ordered
                    </p>
                  </div>
                </Link>
              ))}
            </div>
          </div>
        )}

        {data.favourite_restaurants.length > 0 && (
          <div className="mt-5">
            <p className="mb-2 text-[11px] font-bold uppercase tracking-wider text-ink-muted">
              Most Repeated Restaurants
            </p>
            <div className="flex flex-wrap gap-2.5">
              {data.favourite_restaurants.map((r) => (
                <Link
                  key={r.restaurant_id}
                  href={`/restaurants/${r.restaurant_id}`}
                  className="inline-flex items-center gap-2 rounded-full border border-line bg-cream/50 px-3 py-1.5 text-xs font-semibold text-ink transition hover:border-brand/40"
                >
                  {r.restaurant_image_url ? (
                    <img
                      src={r.restaurant_image_url}
                      alt={r.restaurant_name}
                      loading="lazy"
                      className="h-6 w-6 rounded-full object-cover"
                    />
                  ) : (
                    <Store className="h-3.5 w-3.5 text-brand" />
                  )}
                  <span>{r.restaurant_name}</span>
                  <span className="rounded-full bg-brand-accent-soft px-2 py-0.5 text-[10px] font-bold text-brand">
                    {r.times_ordered}×
                  </span>
                </Link>
              ))}
            </div>
          </div>
        )}
      </div>

      <ReorderSafetyModal
        preview={preview}
        busy={busy}
        onClose={() => setPreview(null)}
        onConfirm={confirmReorder}
      />
    </section>
  );
}

export function FavouritesCard() {
  const { user, toggleFavRestaurant, toggleFavDish } = useApp();
  const [rests, setRests] = useState<any[]>([]);
  const [dishes, setDishes] = useState<any[]>([]);

  useEffect(() => {
    if (!user) return;
    favouritesApi.listRestaurants().then((r) => setRests(r.restaurants || [])).catch(() => {});
    favouritesApi.listDishes().then((d) => setDishes(d.dishes || [])).catch(() => {});
  }, [user]);

  if (!user) return null;

  return (
    <section
      id="favourites"
      className="mt-8 rounded-3xl border border-line bg-white p-6 shadow-soft sm:p-8"
    >
      <div className="flex items-center gap-2.5">
        <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-rose-50 text-rose-600">
          <Heart className="h-4 w-4" />
        </span>
        <div>
          <h2 className="text-base font-bold text-ink">Saved Favourites</h2>
          <p className="text-xs text-ink-muted">
            Your favourite restaurants and dishes saved in your account.
          </p>
        </div>
      </div>

      {rests.length === 0 && dishes.length === 0 ? (
        <p className="mt-4 text-xs text-ink-muted">No saved favourites yet.</p>
      ) : (
        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
          {rests.map((r) => (
            <div
              key={r.restaurant_id}
              className="flex items-center justify-between gap-2 rounded-2xl border border-line bg-cream/40 px-3.5 py-2.5 text-xs"
            >
              <Link
                href={`/restaurants/${r.restaurant_id}`}
                className="min-w-0 truncate font-bold text-ink hover:text-brand"
              >
                {r.name} · {r.city}
              </Link>
              <button
                type="button"
                onClick={async () => {
                  await toggleFavRestaurant(r.restaurant_id);
                  setRests((prev) => prev.filter((x) => x.restaurant_id !== r.restaurant_id));
                }}
                aria-label="Remove restaurant favourite"
                className="text-ink-muted hover:text-red-600"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
          {dishes.map((d) => (
            <div
              key={d.dish_id}
              className="flex items-center justify-between gap-2 rounded-2xl border border-line bg-cream/40 px-3.5 py-2.5 text-xs"
            >
              <span className={cn("min-w-0 truncate font-semibold text-ink")}>
                {d.name} · {formatINR(d.price)}
              </span>
              <button
                type="button"
                onClick={async () => {
                  await toggleFavDish(d.dish_id);
                  setDishes((prev) => prev.filter((x) => x.dish_id !== d.dish_id));
                }}
                aria-label="Remove dish favourite"
                className="text-ink-muted hover:text-red-600"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
