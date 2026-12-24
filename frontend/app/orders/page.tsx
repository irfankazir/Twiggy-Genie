"use client";

import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  CheckCircle2,
  Clock,
  ChefHat,
  Bike,
  PackageCheck,
  XCircle,
  MapPin,
  RefreshCw,
  RotateCcw,
  Search,
  Star,
  Store,
  LifeBuoy,
  Tag,
  Gift,
  Calendar,
} from "lucide-react";
import { Navbar } from "@/components/Navbar";
import { DeliveryMap } from "@/components/DeliveryMap";
import {
  OrderAgainPanel,
  ReorderSafetyModal,
  type ReorderPreview,
} from "@/components/OrderAgainSection";
import { useApp } from "@/components/AppProvider";
import { API_BASE, api, getStoredToken, reorderApi } from "@/lib/api";
import type { Order } from "@/types";
import { cn, formatINR } from "@/lib/utils";

type EnrichedOrder = Order & {
  restaurant_image_url?: string | null;
  restaurant_is_open?: boolean;
  payment_status?: string;
  payment_method?: string | null;
  review_rating?: number | null;
  can_reorder?: boolean;
};

type StatusTab = "all" | "active" | "completed" | "cancelled";

const STEPS = [
  { key: "PLACED", label: "Placed", icon: PackageCheck },
  { key: "ACCEPTED", label: "Accepted", icon: CheckCircle2 },
  { key: "PREPARING", label: "Preparing", icon: ChefHat },
  { key: "OUT_FOR_DELIVERY", label: "Out for delivery", icon: Bike },
  { key: "DELIVERED", label: "Delivered", icon: CheckCircle2 },
];

const STATUS_TABS: { key: StatusTab; label: string }[] = [
  { key: "all", label: "All orders" },
  { key: "active", label: "Active" },
  { key: "completed", label: "Delivered" },
  { key: "cancelled", label: "Cancelled" },
];

function OrdersInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user, loadingAuth, refreshCart, showToast } = useApp();

  const [orders, setOrders] = useState<EnrichedOrder[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [cancelling, setCancelling] = useState(false);

  // Filters
  const [statusTab, setStatusTab] = useState<StatusTab>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");

  // Smart Reorder modal
  const [reorderPreview, setReorderPreview] = useState<ReorderPreview | null>(null);
  const [reorderBusy, setReorderBusy] = useState(false);

  const [trackingMap, setTrackingMap] = useState<{
    restaurant: {
      id: string;
      name: string;
      city: string;
      lat: number;
      lng: number;
      directions_url: string;
    };
    destination: { label: string; lat: number; lng: number };
    distance_km: number;
    distance_remaining_km: number | null;
    travel_minutes: number;
    route_source: string;
    polyline: [number, number][];
    rider: {
      lat: number;
      lng: number;
      progress_percent: number;
      simulated: boolean;
      label: string;
    } | null;
    notice?: string | null;
  } | null>(null);

  const loadOrders = useCallback(async () => {
    if (!user) return;
    try {
      const res = await reorderApi.history({
        status: statusTab,
        q: searchQuery.trim() || undefined,
      });
      const data: EnrichedOrder[] = res.orders || [];
      setOrders(data);
      const qid = searchParams?.get("id");
      if (qid && data.some((o) => o.order_id === qid)) setSelectedId(qid);
      else if (data.length > 0 && (!selectedId || !data.some((o) => o.order_id === selectedId))) {
        setSelectedId(data[0].order_id);
      }
    } catch {
      // fallback to base listOrders if history endpoint fails
      try {
        const data = await api.listOrders();
        setOrders(data);
      } catch {
        setOrders([]);
      }
    } finally {
      setLoading(false);
    }
  }, [user, statusTab, searchQuery, searchParams, selectedId]);

  useEffect(() => {
    if (user) loadOrders();
    else setLoading(false);
  }, [user, loadOrders]);

  // Real-time SSE updates for live order tracking
  useEffect(() => {
    if (!user) return;
    const token = getStoredToken();
    if (!token) return;
    const controller = new AbortController();

    (async () => {
      try {
        const res = await fetch(`${API_BASE}/api/orders/stream`, {
          headers: { Authorization: `Bearer ${token}` },
          signal: controller.signal,
        });
        if (!res.ok || !res.body) return;
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const blocks = buffer.split("\n\n");
          buffer = blocks.pop() || "";
          for (const block of blocks) {
            if (block.includes("event: order_status")) {
              loadOrders();
            }
          }
        }
      } catch {
        // aborted
      }
    })();

    return () => controller.abort();
  }, [user, loadOrders]);

  // Client-side date range filter on persisted created_at timestamps
  const filteredOrders = useMemo(() => {
    return orders.filter((o) => {
      if (dateFrom) {
        const fromTs = new Date(`${dateFrom}T00:00:00`).getTime();
        if (new Date(o.created_at).getTime() < fromTs) return false;
      }
      if (dateTo) {
        const toTs = new Date(`${dateTo}T23:59:59.999`).getTime();
        if (new Date(o.created_at).getTime() > toTs) return false;
      }
      return true;
    });
  }, [orders, dateFrom, dateTo]);

  const activeOrder =
    filteredOrders.find((o) => o.order_id === selectedId) || filteredOrders[0] || null;
  const activeStepIdx = activeOrder ? STEPS.findIndex((s) => s.key === activeOrder.status) : -1;

  useEffect(() => {
    if (!activeOrder || !user) {
      setTrackingMap(null);
      return;
    }
    let cancelled = false;
    api
      .getOrderTrackingMap(activeOrder.order_id)
      .then((m) => {
        if (!cancelled) setTrackingMap(m);
      })
      .catch(() => {
        if (!cancelled) setTrackingMap(null);
      });
    return () => {
      cancelled = true;
    };
  }, [activeOrder?.order_id, activeOrder?.status, user]);

  const handleCancel = async (orderId: string) => {
    setCancelling(true);
    try {
      const res = await api.cancelOrder(orderId);
      setOrders((prev) =>
        prev.map((o) => (o.order_id === orderId ? { ...o, ...res.order } : o))
      );
      showToast(res.message, "info");
    } catch (err: unknown) {
      const e = err as { message?: string };
      showToast(e.message || "Could not cancel order.", "error");
    } finally {
      setCancelling(false);
    }
  };

  const handleStartReorder = async (orderId: string) => {
    if (reorderBusy) return;
    setReorderBusy(true);
    try {
      const check = await reorderApi.reorder(orderId, true);
      setReorderPreview(check);
    } catch (err: unknown) {
      showToast(
        (err as { message?: string })?.message || "Could not check reorder eligibility.",
        "error"
      );
    } finally {
      setReorderBusy(false);
    }
  };

  const handleConfirmReorder = async () => {
    if (!reorderPreview || reorderBusy) return;
    setReorderBusy(true);
    try {
      const res = await reorderApi.reorder(reorderPreview.order_id, false, true);
      if (res.added_to_cart) {
        await refreshCart();
        showToast(
          "Eligible items added to your cart. Review prices before confirming checkout.",
          "success"
        );
        setReorderPreview(null);
        router.push("/checkout");
      } else {
        setReorderPreview(res);
      }
    } catch (err: unknown) {
      showToast((err as { message?: string })?.message || "Reorder failed.", "error");
    } finally {
      setReorderBusy(false);
    }
  };

  if (loadingAuth || loading) {
    return (
      <div className="min-h-screen bg-cream">
        <Navbar />
        <div className="py-20 text-center text-sm text-ink-muted">Loading orders...</div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-cream">
      <Navbar />
      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:px-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-brand">
              Order history · Real-time tracking · Smart reorder
            </p>
            <h1 className="mt-1 text-3xl font-bold tracking-tight text-ink">Orders &amp; tracking</h1>
          </div>
          {user && (
            <button
              type="button"
              onClick={loadOrders}
              className="inline-flex items-center gap-1.5 rounded-full border border-line bg-white px-4 py-2 text-xs font-semibold text-ink hover:border-brand/40"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh
            </button>
          )}
        </div>

        {user && (
          <div className="mt-6">
            <OrderAgainPanel redirectToCart />
          </div>
        )}

        {!user ? (
          <div className="mt-10 rounded-3xl border border-line bg-white p-12 text-center shadow-soft">
            <h2 className="text-lg font-bold text-ink">Sign in to view your orders</h2>
            <Link
              href="/auth"
              className="mt-4 inline-flex rounded-full bg-brand px-6 py-2.5 text-sm font-semibold text-white"
            >
              Sign in
            </Link>
          </div>
        ) : (
          <>
            {/* Filter Bar */}
            <div className="mt-6 rounded-3xl border border-line bg-white p-4 shadow-soft">
              <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                <div className="flex flex-wrap gap-1.5">
                  {STATUS_TABS.map((tab) => (
                    <button
                      key={tab.key}
                      type="button"
                      onClick={() => setStatusTab(tab.key)}
                      className={cn(
                        "rounded-full px-3.5 py-1.5 text-xs font-semibold transition",
                        statusTab === tab.key
                          ? "bg-brand text-white"
                          : "border border-line bg-cream/60 text-ink-muted hover:border-brand/40 hover:text-brand"
                      )}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted" />
                    <input
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Search order ID or restaurant"
                      className="w-full rounded-full border border-line bg-cream/40 py-1.5 pl-8 pr-3 text-xs text-ink outline-none focus:border-brand focus:bg-white sm:w-56"
                    />
                  </div>
                  <div className="flex items-center gap-1.5 text-xs text-ink-muted">
                    <Calendar className="h-3.5 w-3.5 shrink-0" />
                    <input
                      type="date"
                      value={dateFrom}
                      onChange={(e) => setDateFrom(e.target.value)}
                      aria-label="From date"
                      className="rounded-full border border-line bg-cream/40 px-2.5 py-1 text-[11px] text-ink outline-none focus:border-brand"
                    />
                    <span>–</span>
                    <input
                      type="date"
                      value={dateTo}
                      onChange={(e) => setDateTo(e.target.value)}
                      aria-label="To date"
                      className="rounded-full border border-line bg-cream/40 px-2.5 py-1 text-[11px] text-ink outline-none focus:border-brand"
                    />
                    {(dateFrom || dateTo) && (
                      <button
                        type="button"
                        onClick={() => {
                          setDateFrom("");
                          setDateTo("");
                        }}
                        className="ml-1 text-[11px] font-semibold text-brand hover:underline"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>

            {filteredOrders.length === 0 ? (
              <div className="mt-8 rounded-3xl border border-line bg-white p-12 text-center shadow-soft">
                <PackageCheck className="mx-auto h-10 w-10 text-ink-muted" />
                <h2 className="mt-3 text-lg font-bold text-ink">
                  {orders.length === 0 && statusTab === "all" && !searchQuery
                    ? "No orders placed yet"
                    : "No matching orders"}
                </h2>
                <p className="mt-1 text-sm text-ink-muted">
                  {orders.length === 0 && statusTab === "all" && !searchQuery
                    ? "Chat with Genie or explore restaurants to place your first verified order."
                    : "Try adjusting your status filter, search query, or date range."}
                </p>
                {orders.length === 0 && statusTab === "all" && !searchQuery && (
                  <Link
                    href="/chat"
                    className="mt-5 inline-flex rounded-full bg-brand px-6 py-2.5 text-sm font-semibold text-white"
                  >
                    Chat with Genie
                  </Link>
                )}
              </div>
            ) : (
              <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-12">
                {/* Order List */}
                <div className="space-y-3 lg:col-span-4">
                  {filteredOrders.map((o) => {
                    const selected = activeOrder?.order_id === o.order_id;
                    return (
                      <div
                        key={o.order_id}
                        className={cn(
                          "rounded-2xl border p-4 transition",
                          selected
                            ? "border-brand bg-white shadow-card"
                            : "border-line bg-white/80 hover:border-brand/30"
                        )}
                      >
                        <button
                          type="button"
                          onClick={() => setSelectedId(o.order_id)}
                          className="w-full text-left"
                        >
                          <div className="flex items-start gap-3">
                            {o.restaurant_image_url ? (
                              <img
                                src={o.restaurant_image_url}
                                alt={o.restaurant_name}
                                loading="lazy"
                                className="h-12 w-12 shrink-0 rounded-xl border border-line object-cover"
                              />
                            ) : (
                              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-line bg-cream text-brand">
                                <Store className="h-4 w-4" />
                              </div>
                            )}
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center justify-between gap-2">
                                <span className="truncate font-mono text-[11px] font-bold text-ink">
                                  {o.order_id}
                                </span>
                                <span
                                  className={cn(
                                    "shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase",
                                    o.status === "DELIVERED"
                                      ? "bg-emerald-50 text-emerald-800"
                                      : o.status === "CANCELLED"
                                      ? "bg-red-50 text-red-700"
                                      : "bg-brand-accent-soft text-brand"
                                  )}
                                >
                                  {o.status.replaceAll("_", " ")}
                                </span>
                              </div>
                              <p className="mt-0.5 truncate text-sm font-semibold text-ink">
                                {o.restaurant_name}
                              </p>
                              <p className="mt-0.5 text-[11px] text-ink-muted">
                                {new Date(o.created_at).toLocaleDateString()} ·{" "}
                                {o.items.reduce((s, it) => s + it.quantity, 0)} item(s)
                              </p>
                            </div>
                          </div>

                          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-2 text-xs">
                            <div className="flex items-center gap-1.5">
                              {o.payment_method && (
                                <span className="rounded-full bg-cream px-2 py-0.5 text-[10px] font-semibold uppercase text-ink-muted">
                                  {o.payment_method.replaceAll("_", " ")}
                                </span>
                              )}
                              {o.payment_status && o.payment_status !== "UNRECORDED" && (
                                <span className="rounded-full bg-cream px-2 py-0.5 text-[10px] font-semibold uppercase text-ink-muted">
                                  {o.payment_status}
                                </span>
                              )}
                              {typeof o.review_rating === "number" && (
                                <span className="inline-flex items-center gap-0.5 rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                                  <Star className="h-2.5 w-2.5 fill-amber-400 text-amber-400" />
                                  {o.review_rating}
                                </span>
                              )}
                            </div>
                            <span className="font-bold text-ink">{formatINR(o.total)}</span>
                          </div>
                        </button>

                        {o.items.length > 0 && (
                          <button
                            type="button"
                            disabled={reorderBusy}
                            onClick={() => handleStartReorder(o.order_id)}
                            className="mt-2.5 inline-flex w-full items-center justify-center gap-1.5 rounded-full border border-brand/25 bg-brand-accent-soft/40 px-3 py-1.5 text-xs font-semibold text-brand transition hover:bg-brand-accent-soft disabled:opacity-50"
                          >
                            <RotateCcw className="h-3 w-3" />
                            Reorder
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>

                {/* Active Order Detail & Timeline */}
                {activeOrder && (
                  <div className="lg:col-span-8">
                    <div className="overflow-hidden rounded-3xl border border-line bg-white shadow-card">
                      <div className="flex flex-wrap items-center justify-between gap-3 bg-brand px-6 py-5 text-white">
                        <div className="flex items-center gap-3">
                          {activeOrder.restaurant_image_url ? (
                            <img
                              src={activeOrder.restaurant_image_url}
                              alt={activeOrder.restaurant_name}
                              className="h-12 w-12 rounded-xl border border-white/25 object-cover"
                            />
                          ) : (
                            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-white/15 text-brand-accent">
                              <Store className="h-5 w-5" />
                            </div>
                          )}
                          <div>
                            <p className="font-mono text-xs text-brand-accent">
                              {activeOrder.order_id}
                            </p>
                            <h2 className="mt-0.5 text-xl font-bold">
                              {activeOrder.restaurant_name}
                            </h2>
                            <p className="text-[11px] text-white/75">
                              Placed {new Date(activeOrder.created_at).toLocaleString()}
                              {activeOrder.payment_status &&
                              activeOrder.payment_status !== "UNRECORDED"
                                ? ` · Payment: ${activeOrder.payment_status}`
                                : ""}
                            </p>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <span className="inline-flex items-center gap-1 rounded-full bg-white/15 px-3 py-1 text-xs font-semibold">
                            <Clock className="h-3.5 w-3.5 text-brand-accent" />
                            ETA ~{activeOrder.eta_minutes} min
                          </span>
                          <button
                            type="button"
                            disabled={reorderBusy}
                            onClick={() => handleStartReorder(activeOrder.order_id)}
                            className="inline-flex items-center gap-1 rounded-full bg-brand-accent px-3.5 py-1 text-xs font-bold text-brand transition hover:bg-white disabled:opacity-50"
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                            Reorder
                          </button>
                          {["PLACED", "ACCEPTED", "PREPARING"].includes(activeOrder.status) && (
                            <button
                              type="button"
                              onClick={() => handleCancel(activeOrder.order_id)}
                              disabled={cancelling}
                              className="inline-flex items-center gap-1 rounded-full border border-white/30 px-3 py-1 text-xs font-semibold text-white transition hover:border-red-600 hover:bg-red-600"
                            >
                              <XCircle className="h-3.5 w-3.5" />
                              {cancelling ? "Cancelling..." : "Cancel"}
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="p-6">
                        {/* Horizontal Progress Timeline */}
                        {activeOrder.status === "CANCELLED" ? (
                          <div className="rounded-2xl border border-red-200 bg-red-50 p-4 text-sm font-medium text-red-800">
                            This order has been cancelled.
                          </div>
                        ) : (
                          <div className="grid grid-cols-5 gap-2">
                            {STEPS.map((step, idx) => {
                              const Icon = step.icon;
                              const done = idx <= activeStepIdx;
                              const current = idx === activeStepIdx;
                              return (
                                <div
                                  key={step.key}
                                  className="flex flex-col items-center text-center"
                                >
                                  <div
                                    className={cn(
                                      "flex h-10 w-10 items-center justify-center rounded-full border-2 transition-all",
                                      done
                                        ? "border-brand bg-brand text-brand-accent"
                                        : "border-line bg-cream text-ink-muted",
                                      current && "ring-4 ring-brand-accent/40"
                                    )}
                                  >
                                    <Icon className="h-4 w-4" />
                                  </div>
                                  <span
                                    className={cn(
                                      "mt-2 text-[10px] font-semibold sm:text-xs",
                                      done ? "text-brand" : "text-ink-muted"
                                    )}
                                  >
                                    {step.label}
                                  </span>
                                </div>
                              );
                            })}
                          </div>
                        )}

                        {/* Interactive Delivery Map */}
                        {trackingMap && (
                          <div className="mt-6">
                            <DeliveryMap
                              restaurant={{
                                lat: trackingMap.restaurant.lat,
                                lng: trackingMap.restaurant.lng,
                                label: trackingMap.restaurant.name,
                              }}
                              destination={{
                                lat: trackingMap.destination.lat,
                                lng: trackingMap.destination.lng,
                                label: trackingMap.destination.label,
                              }}
                              polyline={trackingMap.polyline}
                              rider={trackingMap.rider}
                              distanceKm={
                                trackingMap.distance_remaining_km ?? trackingMap.distance_km
                              }
                              travelMinutes={trackingMap.travel_minutes}
                              routeSource={trackingMap.route_source}
                              notice={trackingMap.notice}
                              directionsUrl={trackingMap.restaurant.directions_url}
                              heightClass="h-72"
                            />
                          </div>
                        )}

                        {/* Address & Items */}
                        <div className="mt-6 flex items-start gap-2 rounded-2xl bg-cream px-4 py-3 text-xs text-ink">
                          <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-brand" />
                          <span>
                            <strong>Delivering to:</strong> {activeOrder.delivery_address}
                            {activeOrder.delivery_instructions
                              ? ` · Note: ${activeOrder.delivery_instructions}`
                              : ""}
                          </span>
                        </div>

                        <div className="mt-5 divide-y divide-line text-sm">
                          {activeOrder.items.map((item) => (
                            <div
                              key={item.dish_id}
                              className="flex items-center justify-between py-2.5"
                            >
                              <span>
                                <strong className="font-semibold">{item.quantity}×</strong>{" "}
                                {item.dish_name}
                                <span className="ml-2 text-xs text-ink-muted">
                                  ({formatINR(item.unit_price)} each)
                                </span>
                              </span>
                              <span className="font-semibold">{formatINR(item.line_total)}</span>
                            </div>
                          ))}
                        </div>

                        <div className="mt-3 space-y-1 border-t border-line pt-3 text-xs text-ink-muted">
                          <div className="flex justify-between">
                            <span>Subtotal</span>
                            <span>{formatINR(activeOrder.subtotal)}</span>
                          </div>
                          <div className="flex justify-between">
                            <span>Delivery + platform + taxes</span>
                            <span>
                              {formatINR(
                                activeOrder.delivery_fee +
                                  activeOrder.platform_fee +
                                  activeOrder.taxes
                              )}
                            </span>
                          </div>
                          {activeOrder.coupon_discount && activeOrder.coupon_discount > 0 ? (
                            <div className="flex justify-between text-emerald-700">
                              <span className="inline-flex items-center gap-1 font-medium">
                                <Tag className="h-3 w-3" />
                                Coupon {activeOrder.coupon_code ? `(${activeOrder.coupon_code})` : ""}
                              </span>
                              <span className="font-semibold">
                                -{formatINR(activeOrder.coupon_discount)}
                              </span>
                            </div>
                          ) : null}
                          {activeOrder.loyalty_discount && activeOrder.loyalty_discount > 0 ? (
                            <div className="flex justify-between text-emerald-700">
                              <span className="inline-flex items-center gap-1 font-medium">
                                <Gift className="h-3 w-3" />
                                Loyalty redeemed
                                {activeOrder.loyalty_points_redeemed
                                  ? ` (${activeOrder.loyalty_points_redeemed} pts)`
                                  : ""}
                              </span>
                              <span className="font-semibold">
                                -{formatINR(activeOrder.loyalty_discount)}
                              </span>
                            </div>
                          ) : null}
                          <div className="flex justify-between pt-1.5 text-base font-bold text-ink">
                            <span>Total Paid</span>
                            <span>{formatINR(activeOrder.total)}</span>
                          </div>
                        </div>

                        {/* Actions row */}
                        <div className="mt-5 flex flex-wrap items-center gap-2.5">
                          <Link
                            href={`/restaurants/${activeOrder.restaurant_id}`}
                            className="inline-flex items-center gap-1.5 rounded-full border border-line bg-cream px-4 py-2 text-xs font-semibold text-ink hover:border-brand/40"
                          >
                            <Store className="h-3.5 w-3.5 text-brand" />
                            View Restaurant
                          </Link>
                          <Link
                            href={`/support?order_id=${encodeURIComponent(activeOrder.order_id)}`}
                            className="inline-flex items-center gap-1.5 rounded-full border border-line bg-white px-4 py-2 text-xs font-semibold text-ink hover:border-brand/40"
                          >
                            <LifeBuoy className="h-3.5 w-3.5 text-brand" />
                            Need help / Support
                          </Link>
                        </div>

                        {/* History Log */}
                        <div className="mt-6 border-t border-line pt-5">
                          <h3 className="text-xs font-bold uppercase tracking-[0.14em] text-ink-muted">
                            Status History
                          </h3>
                          <div className="mt-3 space-y-2.5">
                            {activeOrder.status_history.map((h, i) => (
                              <div key={i} className="flex items-start gap-3 text-xs">
                                <span className="mt-1 h-2 w-2 shrink-0 rounded-full bg-brand" />
                                <div className="flex-1">
                                  <p className="font-semibold text-ink">
                                    {h.status.replaceAll("_", " ")}
                                  </p>
                                  <p className="text-ink-muted">{h.note}</p>
                                </div>
                                <span className="shrink-0 text-[11px] text-ink-muted">
                                  {new Date(h.timestamp).toLocaleTimeString()}
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </main>

      <ReorderSafetyModal
        preview={reorderPreview}
        busy={reorderBusy}
        onClose={() => setReorderPreview(null)}
        onConfirm={handleConfirmReorder}
      />
    </div>
  );
}

export default function OrdersPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-cream text-sm text-ink-muted">
          Loading orders...
        </div>
      }
    >
      <OrdersInner />
    </Suspense>
  );
}
