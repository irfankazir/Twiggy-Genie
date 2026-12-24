"use client";

import { useState } from "react";
import Link from "next/link";
import { Minus, Plus, ShoppingBag, Trash2, Clock, ShieldCheck, ArrowRight, X, Utensils } from "lucide-react";
import { useApp } from "./AppProvider";
import { api } from "@/lib/api";
import { formatINR } from "@/lib/utils";
import type { Order, OrderPreview } from "@/types";
import { OrderPreviewCard } from "./OrderPreviewCard";
import { DietDot } from "./Badges";

function CartThumb({ src, alt }: { src?: string | null; alt: string }) {
  const [failed, setFailed] = useState(false);
  if (!src || failed) {
    return (
      <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-line bg-cream text-ink-muted">
        <Utensils className="h-4 w-4 opacity-70" />
      </div>
    );
  }
  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      decoding="async"
      onError={() => setFailed(true)}
      className="h-11 w-11 shrink-0 rounded-xl border border-line object-cover"
    />
  );
}

export function CartPanel({
  onOrderPlaced,
  onClose,
}: {
  onOrderPlaced?: (order: Order) => void;
  onClose?: () => void;
}) {
  const { user, cart, setCart, showToast } = useApp();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [preview, setPreview] = useState<OrderPreview | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  const handleQty = async (dishId: string, nextQty: number) => {
    setBusyId(dishId);
    setPreview(null);
    try {
      const updated = await api.updateCartItem(dishId, nextQty);
      setCart(updated);
    } catch (err: unknown) {
      const e = err as { message?: string };
      showToast(e.message || "Could not update item.", "error");
    } finally {
      setBusyId(null);
    }
  };

  const handleClear = async () => {
    setBusyId("__all__");
    setPreview(null);
    try {
      const updated = await api.clearCart();
      setCart(updated);
    } finally {
      setBusyId(null);
    }
  };

  const handlePreview = async () => {
    setPreviewLoading(true);
    try {
      const p = await api.previewOrder("");
      setPreview(p);
    } catch (err: unknown) {
      const e = err as { message?: string };
      showToast(e.message || "Unable to preview order.", "error");
    } finally {
      setPreviewLoading(false);
    }
  };

  if (!user) {
    return (
      <div className="flex h-full flex-col items-center justify-center p-6 text-center">
        <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-cream text-ink-muted">
          <ShoppingBag className="h-5 w-5" />
        </div>
        <h3 className="mt-3 text-sm font-semibold text-ink">Your cart awaits</h3>
        <p className="mt-1 text-xs text-ink-muted">
          Sign in so Genie can enforce your dietary & allergen profile on every item.
        </p>
        <Link
          href="/auth"
          className="mt-4 rounded-full bg-brand px-4 py-1.5 text-xs font-semibold text-white hover:bg-brand-dark"
        >
          Sign in
        </Link>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col bg-white">
      <div className="flex shrink-0 items-center justify-between border-b border-line px-4 py-3.5">
        <div className="flex items-center gap-2">
          <ShoppingBag className="h-4 w-4 text-brand" />
          <h3 className="text-sm font-bold text-ink">Live Cart</h3>
          <span className="rounded-full bg-brand-accent-soft px-2 py-0.5 text-[11px] font-bold text-brand">
            {cart.item_count}
          </span>
        </div>
        <div className="flex items-center gap-2">
          {cart.items.length > 0 && (
            <button
              onClick={handleClear}
              disabled={busyId === "__all__"}
              className="text-xs font-medium text-ink-muted transition hover:text-red-600"
            >
              Clear
            </button>
          )}
          {onClose && (
            <button
              onClick={onClose}
              aria-label="Close cart"
              className="flex h-8 w-8 items-center justify-center rounded-full border border-line bg-cream text-ink transition hover:bg-line"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {cart.items.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center p-6 text-center">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-cream text-ink-muted">
            <ShoppingBag className="h-6 w-6" />
          </div>
          <h4 className="mt-3 text-sm font-semibold text-ink">Your cart is empty</h4>
          <p className="mt-1 max-w-[210px] text-xs text-ink-muted">
            Ask Genie for something spicy, Jain, or quick — dishes appear here live with verified totals.
          </p>
          <Link
            href="/restaurants"
            className="mt-4 rounded-full border border-line bg-cream px-4 py-1.5 text-xs font-semibold text-brand transition hover:border-brand/40"
          >
            Discover restaurants
          </Link>
        </div>
      ) : (
        <>
          <div className="flex-1 overflow-y-auto px-4 py-3">
            {cart.restaurant_name && (
              <Link
                href={cart.restaurant_id ? `/restaurants/${cart.restaurant_id}` : "/restaurants"}
                className="mb-3 block rounded-xl border border-line bg-cream/70 px-3 py-2 transition hover:border-brand/30"
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="truncate text-xs font-bold text-ink">{cart.restaurant_name}</p>
                  {cart.eta_minutes && (
                    <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-brand">
                      <Clock className="h-3 w-3" />
                      {cart.eta_minutes}m
                    </span>
                  )}
                </div>
                {cart.cuisine && (
                  <p className="text-[11px] text-ink-muted">
                    {cart.cuisine}
                    {cart.distance_km ? ` · ${cart.distance_km} km away` : ""}
                  </p>
                )}
              </Link>
            )}

            <div className="space-y-2.5">
              {cart.items.map((item) => (
                <div
                  key={item.dish_id}
                  className="rounded-2xl border border-line bg-white p-3 transition hover:border-brand/25"
                >
                  <div className="flex items-start gap-2.5">
                    <CartThumb src={item.dish_image_url} alt={item.dish_name} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-1.5">
                        <div className="flex min-w-0 items-center gap-1.5">
                          <DietDot vegType={item.veg_type} jainFriendly={item.jain_friendly} />
                          <p className="truncate text-xs font-semibold text-ink">{item.dish_name}</p>
                        </div>
                        <button
                          onClick={() => handleQty(item.dish_id, 0)}
                          disabled={busyId === item.dish_id}
                          className="shrink-0 text-ink-muted transition hover:text-red-600"
                          title="Remove item"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      <p className="mt-0.5 text-[11px] text-ink-muted">
                        {formatINR(item.unit_price)} each
                      </p>
                    </div>
                  </div>

                  <div className="mt-2.5 flex items-center justify-between">
                    <div className="inline-flex items-center gap-2 rounded-full border border-line bg-cream px-1.5 py-0.5">
                      <button
                        onClick={() => handleQty(item.dish_id, item.quantity - 1)}
                        disabled={busyId === item.dish_id}
                        className="flex h-6 w-6 items-center justify-center rounded-full bg-white text-ink shadow-sm transition hover:bg-brand hover:text-white"
                      >
                        <Minus className="h-3 w-3" />
                      </button>
                      <span className="min-w-[16px] text-center text-xs font-bold text-ink">
                        {item.quantity}
                      </span>
                      <button
                        onClick={() => handleQty(item.dish_id, item.quantity + 1)}
                        disabled={busyId === item.dish_id}
                        className="flex h-6 w-6 items-center justify-center rounded-full bg-white text-ink shadow-sm transition hover:bg-brand hover:text-white"
                      >
                        <Plus className="h-3 w-3" />
                      </button>
                    </div>
                    <span className="text-xs font-bold text-ink">
                      {formatINR(item.line_total)}
                    </span>
                  </div>
                </div>
              ))}
            </div>

            {preview && (
              <div className="relative mt-3">
                <button
                  onClick={() => setPreview(null)}
                  className="absolute right-2 top-5 z-10 flex h-6 w-6 items-center justify-center rounded-full bg-white/20 text-white hover:bg-white/30"
                  title="Close preview"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
                <OrderPreviewCard
                  preview={preview}
                  onOrderPlaced={(o) => {
                    setPreview(null);
                    onOrderPlaced?.(o);
                  }}
                />
              </div>
            )}
          </div>

          {!preview && (
            <div className="border-t border-line bg-cream/40 px-4 py-3.5">
              <div className="space-y-1 text-xs text-ink-muted">
                <div className="flex justify-between">
                  <span>Subtotal</span>
                  <span className="text-ink">{formatINR(cart.subtotal)}</span>
                </div>
                <div className="flex justify-between">
                  <span>Delivery fee</span>
                  <span className="text-ink">{formatINR(cart.delivery_fee)}</span>
                </div>
                <div className="flex justify-between">
                  <span>Platform fee & taxes</span>
                  <span className="text-ink">{formatINR(cart.platform_fee + cart.taxes)}</span>
                </div>
                <div className="flex justify-between border-t border-line pt-2 text-sm font-bold text-ink">
                  <span>Total</span>
                  <span>{formatINR(cart.total)}</span>
                </div>
              </div>

              <div className="mt-2.5 flex items-center gap-1.5 text-[11px] text-emerald-800">
                <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                <span className="truncate">
                  {cart.validation_ok
                    ? `Checked for ${user.diet} diet${
                        user.allergens.length ? ` · No ${user.allergens.join(", ")}` : ""
                      }`
                    : cart.validation_messages[0]}
                </span>
              </div>

              {cart.requires_high_value_ack && (
                <p className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] font-medium text-amber-800">
                  Above ₹2,000 — extra confirmation required at checkout.
                </p>
              )}

              <button
                onClick={handlePreview}
                disabled={previewLoading || !cart.validation_ok}
                className="mt-3 flex w-full items-center justify-center gap-2 rounded-full bg-brand py-2.5 text-sm font-semibold text-white transition hover:bg-brand-dark disabled:opacity-50"
              >
                {previewLoading ? "Validating cart..." : "Preview Order"}
                <ArrowRight className="h-4 w-4 text-brand-accent" />
              </button>
              <Link
                href="/checkout"
                className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-full border border-brand/25 bg-white py-2 text-xs font-semibold text-brand transition hover:bg-brand-accent-soft/60"
              >
                Checkout with Map & Payment
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>
          )}
        </>
      )}
    </div>
  );
}
