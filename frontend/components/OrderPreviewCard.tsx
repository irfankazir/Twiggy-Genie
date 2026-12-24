"use client";

import { useState } from "react";
import { AlertTriangle, CheckCircle2, Clock, MapPin, ShieldCheck } from "lucide-react";
import type { Order, OrderPreview } from "@/types";
import { api } from "@/lib/api";
import { formatINR } from "@/lib/utils";
import { useApp } from "./AppProvider";
import Link from "next/link";

export function OrderPreviewCard({
  preview,
  onOrderPlaced,
}: {
  preview: OrderPreview;
  onOrderPlaced?: (order: Order) => void;
}) {
  const { refreshCart, showToast } = useApp();
  const [hvAck, setHvAck] = useState(false);
  const [placing, setPlacing] = useState(false);
  const [placed, setPlaced] = useState<Order | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleConfirm = async () => {
    if (preview.requires_high_value_ack && !hvAck) {
      setError("Please check the high-value order acknowledgement box above.");
      return;
    }
    setPlacing(true);
    setError(null);
    try {
      const order = await api.placeOrder(preview.confirmation_id, hvAck);
      setPlaced(order);
      await refreshCart();
      showToast(`Order ${order.order_id} placed!`, "success");
      onOrderPlaced?.(order);
    } catch (err: unknown) {
      const e = err as { message?: string };
      setError(e.message || "Could not place order.");
      showToast(e.message || "Order confirmation failed.", "error");
    } finally {
      setPlacing(false);
    }
  };

  if (placed) {
    return (
      <div className="mt-3 rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4">
        <div className="flex items-start gap-3">
          <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
          <div className="flex-1">
            <h4 className="text-sm font-bold text-emerald-950">Order Confirmed!</h4>
            <p className="mt-0.5 text-xs text-emerald-800">
              <span className="font-mono font-semibold">{placed.order_id}</span> ·{" "}
              {placed.restaurant_name} · {formatINR(placed.total)} · ETA ~{placed.eta_minutes} min
            </p>
            <Link
              href={`/orders?id=${placed.order_id}`}
              className="mt-3 inline-flex items-center rounded-full bg-brand px-4 py-1.5 text-xs font-semibold text-white transition hover:bg-brand-dark"
            >
              Track Live Order
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="mt-3 overflow-hidden rounded-2xl border border-brand/25 bg-white shadow-card">
      <div className="flex items-center justify-between bg-brand px-4 py-3 text-white">
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-brand-accent">
            Order Preview
          </p>
          <h4 className="text-sm font-bold">{preview.restaurant_name}</h4>
        </div>
        <span className="inline-flex items-center gap-1 rounded-full bg-white/15 px-2.5 py-1 text-xs font-medium">
          <Clock className="h-3.5 w-3.5 text-brand-accent" />~{preview.eta_minutes} min
        </span>
      </div>

      <div className="space-y-3 p-4">
        <div className="flex items-start gap-2 rounded-xl bg-cream px-3 py-2 text-xs text-ink">
          <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-brand" />
          <span>{preview.delivery_address}</span>
        </div>

        <div className="divide-y divide-line text-xs">
          {preview.items.map((item) => (
            <div key={item.dish_id} className="flex items-center justify-between py-1.5">
              <span className="text-ink">
                <strong className="font-semibold">{item.quantity}×</strong> {item.dish_name}
              </span>
              <span className="font-medium text-ink">{formatINR(item.line_total)}</span>
            </div>
          ))}
        </div>

        <div className="space-y-1 border-t border-line pt-2.5 text-xs text-ink-muted">
          <div className="flex justify-between">
            <span>Subtotal</span>
            <span>{formatINR(preview.subtotal)}</span>
          </div>
          <div className="flex justify-between">
            <span>Delivery fee</span>
            <span>{formatINR(preview.delivery_fee)}</span>
          </div>
          <div className="flex justify-between">
            <span>Platform fee & taxes</span>
            <span>{formatINR(preview.platform_fee + preview.taxes)}</span>
          </div>
          <div className="flex justify-between border-t border-line pt-2 text-sm font-bold text-ink">
            <span>Total</span>
            <span>{formatINR(preview.total)}</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 rounded-xl bg-emerald-50/70 px-3 py-2 text-[11px] font-medium text-emerald-800 border border-emerald-200/70">
          <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
          Diet verified ({preview.safety_checks.diet}) ·{" "}
          {preview.safety_checks.allergens_checked.length > 0
            ? `Free of ${preview.safety_checks.allergens_checked.join(", ")}`
            : "No allergen conflicts"}
        </div>

        {preview.requires_high_value_ack && (
          <div className="rounded-xl border border-amber-300 bg-amber-50 p-3">
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
              <div className="text-xs text-amber-950">
                <p className="font-semibold">High-Value Order Warning (&gt; ₹2,000)</p>
                <p className="mt-0.5 text-amber-900">
                  Your order total is {formatINR(preview.total)}. Additional confirmation is required.
                </p>
                <label className="mt-2 flex cursor-pointer items-center gap-2 font-medium">
                  <input
                    type="checkbox"
                    checked={hvAck}
                    onChange={(e) => setHvAck(e.target.checked)}
                    className="h-4 w-4 rounded border-amber-400 text-brand focus:ring-brand"
                  />
                  I acknowledge this order exceeds ₹2,000 and want to place it.
                </label>
              </div>
            </div>
          </div>
        )}

        {error && (
          <p className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
            {error}
          </p>
        )}

        <button
          onClick={handleConfirm}
          disabled={placing || (preview.requires_high_value_ack && !hvAck)}
          className="w-full rounded-full bg-brand py-2.5 text-sm font-semibold text-white transition hover:bg-brand-dark disabled:cursor-not-allowed disabled:opacity-50"
        >
          {placing ? "Confirming order..." : `Confirm Order · ${formatINR(preview.total)}`}
        </button>
      </div>
    </div>
  );
}
