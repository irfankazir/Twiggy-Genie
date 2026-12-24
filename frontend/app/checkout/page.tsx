"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Banknote,
  Building2,
  CheckCircle2,
  CreditCard,
  MapPin,
  Search,
  ShieldCheck,
  Smartphone,
  Tag,
  Gift,
  Utensils,
  XCircle,
} from "lucide-react";
import { Navbar } from "@/components/Navbar";
import { DeliveryMap } from "@/components/DeliveryMap";
import { useApp } from "@/components/AppProvider";
import { api, couponsApi, loyaltyApi } from "@/lib/api";
import type { LoyaltyBalance, Order, OrderPreview } from "@/types";
import { cn, formatINR } from "@/lib/utils";

interface PaymentConfig {
  razorpay_configured: boolean;
  mode: string;
  razorpay_key_id: string | null;
  currency: string;
  supported_methods: { id: string; label: string; description: string; online: boolean; available: boolean }[];
}

interface RouteData {
  restaurant: { id: string; name: string; city: string; lat: number; lng: number; directions_url: string };
  destination: { label: string; lat: number; lng: number };
  distance_km: number;
  travel_minutes: number;
  route_source: string;
  polyline: [number, number][];
  notice?: string | null;
}

const METHOD_ICON: Record<string, React.ComponentType<{ className?: string }>> = {
  upi: Smartphone,
  card: CreditCard,
  debit_card: CreditCard,
  netbanking: Building2,
  cod: Banknote,
};

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => {
      open: () => void;
      on: (event: string, cb: (resp: Record<string, unknown>) => void) => void;
    };
  }
}

function loadRazorpayScript(): Promise<boolean> {
  return new Promise((resolve) => {
    if (window.Razorpay) return resolve(true);
    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

export default function CheckoutPage() {
  const { user, loadingAuth, cart, refreshCart, refreshUser, showToast } = useApp();

  const [payConfig, setPayConfig] = useState<PaymentConfig | null>(null);
  const [selectedMethod, setSelectedMethod] = useState<string>("cod");
  const [deliveryInstructions, setDeliveryInstructions] = useState("");
  const [preview, setPreview] = useState<OrderPreview | null>(null);
  const [routeData, setRouteData] = useState<RouteData | null>(null);
  const [hvAck, setHvAck] = useState(false);

  // Coupon & Loyalty state
  const [couponInput, setCouponInput] = useState("");
  const [couponBusy, setCouponBusy] = useState(false);
  const [loyalty, setLoyalty] = useState<LoyaltyBalance | null>(null);
  const [loyaltyBusy, setLoyaltyBusy] = useState(false);

  useEffect(() => {
    if (user) loyaltyApi.balance().then(setLoyalty).catch(() => {});
    else setLoyalty(null);
  }, [user, cart.total]);

  const handleApplyCoupon = async () => {
    if (!couponInput.trim()) return;
    setCouponBusy(true);
    try {
      await couponsApi.apply(couponInput.trim());
      setPreview(null);
      await refreshCart();
      showToast(`Coupon ${couponInput.trim().toUpperCase()} applied!`, "success");
      setCouponInput("");
    } catch (err: unknown) {
      showToast((err as { message?: string })?.message || "Invalid coupon code.", "error");
    } finally {
      setCouponBusy(false);
    }
  };

  const handleRemoveCoupon = async () => {
    setCouponBusy(true);
    try {
      await couponsApi.remove();
      setPreview(null);
      await refreshCart();
      showToast("Coupon removed.", "info");
    } finally {
      setCouponBusy(false);
    }
  };

  const handleToggleLoyalty = async () => {
    if (!loyalty) return;
    setLoyaltyBusy(true);
    try {
      if ((cart.loyalty_points_redeemed ?? 0) > 0) {
        await loyaltyApi.redeem(0);
        showToast("Reward points removed.", "info");
      } else {
        await loyaltyApi.redeem(loyalty.redeem_points_block);
        showToast(`Redeemed ${loyalty.redeem_points_block} pts for ₹${loyalty.redeem_value_inr} off!`, "success");
      }
      setPreview(null);
      await refreshCart();
    } catch (err: unknown) {
      showToast((err as { message?: string })?.message || "Could not redeem points.", "error");
    } finally {
      setLoyaltyBusy(false);
    }
  };

  // Address search
  const [addrQuery, setAddrQuery] = useState("");
  const [addrResults, setAddrResults] = useState<{ display_name: string; lat: number; lng: number; city: string }[]>([]);
  const [searchingAddr, setSearchingAddr] = useState(false);

  // Payment / Order result
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{
    kind: "success" | "failed";
    order?: Order;
    paymentId?: string;
    gatewayPaymentId?: string | null;
    method?: string;
    status?: string;
    message?: string;
  } | null>(null);

  useEffect(() => {
    api.paymentConfig().then((cfg) => {
      setPayConfig(cfg);
      if (cfg.razorpay_configured) setSelectedMethod("upi");
      else setSelectedMethod("cod");
    }).catch(() => {});
  }, []);

  const loadRoute = useCallback(async () => {
    if (!cart.restaurant_id || !user) return;
    try {
      const r = await api.getRoute(cart.restaurant_id, user.lat, user.lng);
      setRouteData(r);
    } catch {
      setRouteData(null);
    }
  }, [cart.restaurant_id, user]);

  useEffect(() => {
    loadRoute();
  }, [loadRoute]);

  const handleSearchAddress = async (e: React.FormEvent) => {
    e.preventDefault();
    if (addrQuery.trim().length < 3) return;
    setSearchingAddr(true);
    try {
      const res = await api.geocodeAddress(addrQuery.trim(), user?.city);
      setAddrResults(res.results || []);
      if (!res.ok && res.message) showToast(res.message, "error");
      else if (res.results.length === 0) showToast("No matching addresses found.", "info");
    } finally {
      setSearchingAddr(false);
    }
  };

  const selectAddress = async (item: { display_name: string; lat: number; lng: number; city: string }) => {
    try {
      await api.createAddress({
        label: "Delivery",
        address_line: item.display_name,
        city: item.city || user?.city || "Bengaluru",
        lat: item.lat,
        lng: item.lng,
        is_default: true,
      });
      await refreshUser();
      setPreview(null);
      setAddrResults([]);
      setAddrQuery("");
      showToast("Delivery address updated and saved!", "success");
    } catch (err: unknown) {
      const e = err as { message?: string };
      showToast(e.message || "Could not update address.", "error");
    }
  };

  const ensurePreview = async (): Promise<OrderPreview | null> => {
    if (preview) return preview;
    try {
      const p = await api.previewOrder(deliveryInstructions);
      setPreview(p);
      return p;
    } catch (err: unknown) {
      const e = err as { message?: string };
      showToast(e.message || "Cart preview validation failed.", "error");
      return null;
    }
  };

  const handlePayAndPlace = async () => {
    setBusy(true);
    setResult(null);
    try {
      const prev = await ensurePreview();
      if (!prev) {
        setBusy(false);
        return;
      }
      if (prev.requires_high_value_ack && !hvAck) {
        showToast("Please acknowledge the high-value order warning (> ₹2,000).", "error");
        setBusy(false);
        return;
      }

      if (selectedMethod === "cod") {
        const res = await api.confirmCodPayment({
          confirmation_id: prev.confirmation_id,
          high_value_acknowledged: hvAck,
        });
        await refreshCart();
        setResult({
          kind: "success",
          order: res.order,
          paymentId: res.payment.payment_id,
          method: "Cash on Delivery",
          status: res.payment.status,
          message: "Order placed! Pay via cash or UPI on delivery.",
        });
        return;
      }

      // Online payment via Razorpay Checkout (TEST MODE)
      const created = await api.createPaymentOrder({
        confirmation_id: prev.confirmation_id,
        payment_method: selectedMethod,
        high_value_acknowledged: hvAck,
      });

      const ok = await loadRazorpayScript();
      if (!ok || !window.Razorpay || !created.razorpay_key_id || !created.payment.gateway_order_id) {
        setResult({
          kind: "failed",
          paymentId: created.payment.payment_id,
          message: "Could not load Razorpay Checkout. Please retry or choose Cash on Delivery.",
        });
        return;
      }

      const rzp = new window.Razorpay({
        key: created.razorpay_key_id,
        amount: created.amount_paise || Math.round(prev.total * 100),
        currency: created.payment.currency || "INR",
        name: "Twiggy Genie",
        description: `${prev.restaurant_name} · Order checkout`,
        order_id: created.payment.gateway_order_id,
        prefill: {
          name: user?.full_name || "Customer",
          email: user?.email || "",
        },
        theme: { color: "#0B0B0B" },
        handler: async (resp: Record<string, string>) => {
          try {
            const verified = await api.verifyPayment({
              payment_id: created.payment.payment_id,
              razorpay_order_id: resp.razorpay_order_id,
              razorpay_payment_id: resp.razorpay_payment_id,
              razorpay_signature: resp.razorpay_signature,
              high_value_acknowledged: hvAck,
            });
            await refreshCart();
            setResult({
              kind: "success",
              order: verified.order,
              paymentId: verified.payment.payment_id,
              gatewayPaymentId: verified.payment.gateway_payment_id,
              method: selectedMethod.toUpperCase(),
              status: verified.payment.status,
              message: "Payment verified and order placed successfully!",
            });
          } catch (err: unknown) {
            const e = err as { message?: string };
            setResult({
              kind: "failed",
              paymentId: created.payment.payment_id,
              message: e.message || "Payment verification failed on backend.",
            });
          }
        },
        modal: {
          ondismiss: async () => {
            await api.failPayment(created.payment.payment_id, "Checkout dismissed by user").catch(() => {});
            setResult({
              kind: "failed",
              paymentId: created.payment.payment_id,
              message: "Payment cancelled. Your cart is still safe — you can retry anytime.",
            });
          },
        },
      });
      rzp.open();
    } catch (err: unknown) {
      const e = err as { message?: string };
      setResult({
        kind: "failed",
        message: e.message || "Unable to initiate checkout.",
      });
    } finally {
      setBusy(false);
    }
  };

  if (loadingAuth) {
    return (
      <div className="min-h-screen bg-cream">
        <Navbar />
        <div className="py-20 text-center text-sm text-ink-muted">Loading checkout...</div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-cream">
      <Navbar />
      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:px-8">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-brand">
              Secure Checkout
            </p>
            <h1 className="mt-1 text-3xl font-bold tracking-tight text-ink">
              Delivery & Payment
            </h1>
          </div>
          <Link href="/addresses" className="text-xs font-semibold text-brand hover:underline">
            Manage saved addresses →
          </Link>
        </div>

        {/* Payment Result Screen */}
        {result && (
          <div
            className={cn(
              "mt-7 rounded-3xl border p-8 shadow-card",
              result.kind === "success"
                ? "border-emerald-200 bg-white"
                : "border-red-200 bg-red-50/70"
            )}
          >
            <div className="flex flex-col items-center text-center sm:flex-row sm:text-left sm:items-start gap-4">
              {result.kind === "success" ? (
                <CheckCircle2 className="h-12 w-12 shrink-0 text-emerald-600" />
              ) : (
                <XCircle className="h-12 w-12 shrink-0 text-red-600" />
              )}
              <div className="flex-1">
                <h2 className="text-xl font-bold text-ink">
                  {result.kind === "success" ? "Order Confirmed!" : "Payment Failed"}
                </h2>
                <p className="mt-1 text-sm text-ink-muted">{result.message}</p>
                <div className="mt-4 flex flex-wrap gap-3 text-xs">
                  {result.order && (
                    <span className="rounded-full bg-brand-accent-soft px-3 py-1 font-mono font-bold text-brand">
                      Order: {result.order.order_id}
                    </span>
                  )}
                  {result.paymentId && (
                    <span className="rounded-full border border-line bg-cream px-3 py-1 font-mono text-ink">
                      Txn: {result.paymentId}
                    </span>
                  )}
                  {result.gatewayPaymentId && (
                    <span className="rounded-full border border-line bg-cream px-3 py-1 font-mono text-ink">
                      Gateway: {result.gatewayPaymentId}
                    </span>
                  )}
                  {result.status && (
                    <span className="rounded-full border border-line bg-white px-3 py-1 font-semibold text-ink">
                      Payment: {result.status}
                    </span>
                  )}
                </div>

                <div className="mt-6 flex flex-wrap gap-3">
                  {result.order && (
                    <Link
                      href={`/orders?id=${result.order.order_id}`}
                      className="rounded-full bg-brand px-6 py-2.5 text-sm font-semibold text-white hover:bg-brand-dark"
                    >
                      Track Delivery on Map
                    </Link>
                  )}
                  <Link
                    href="/payments"
                    className="rounded-full border border-line bg-white px-5 py-2.5 text-sm font-semibold text-ink hover:border-brand/40"
                  >
                    Payment History
                  </Link>
                  {result.kind === "failed" && (
                    <button
                      onClick={() => setResult(null)}
                      className="rounded-full bg-brand px-6 py-2.5 text-sm font-semibold text-white hover:bg-brand-dark"
                    >
                      Retry Payment
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        {!result && !user && (
          <div className="mt-8 rounded-3xl border border-line bg-white p-10 text-center">
            <p className="text-sm text-ink-muted">Sign in to complete checkout.</p>
            <Link
              href="/auth"
              className="mt-4 inline-flex rounded-full bg-brand px-6 py-2.5 text-sm font-semibold text-white"
            >
              Sign in
            </Link>
          </div>
        )}

        {!result && user && cart.items.length === 0 && (
          <div className="mt-8 rounded-3xl border border-line bg-white p-12 text-center shadow-soft">
            <h2 className="text-lg font-bold text-ink">Your cart is empty</h2>
            <p className="mt-1 text-sm text-ink-muted">Add safe dishes before checking out.</p>
            <Link
              href="/restaurants"
              className="mt-5 inline-flex rounded-full bg-brand px-6 py-2.5 text-sm font-semibold text-white"
            >
              Discover restaurants
            </Link>
          </div>
        )}

        {!result && user && cart.items.length > 0 && (
          <div className="mt-7 grid grid-cols-1 gap-6 lg:grid-cols-12">
            {/* Left Column: Address, Map, Payment Method */}
            <div className="space-y-6 lg:col-span-7">
              {/* Delivery Address + Search */}
              <section className="rounded-3xl border border-line bg-white p-6 shadow-soft">
                <div className="flex items-center gap-2">
                  <MapPin className="h-4 w-4 text-brand" />
                  <h2 className="text-base font-bold text-ink">Delivery Address</h2>
                </div>
                <div className="mt-3 rounded-2xl border border-line bg-cream/60 px-4 py-3 text-sm text-ink">
                  <p className="font-semibold">{user.city}</p>
                  <p className="text-xs text-ink-muted">{user.address}</p>
                  <p className="mt-1 font-mono text-[10px] text-ink-muted">
                    Coords: {user.lat.toFixed(5)}, {user.lng.toFixed(5)}
                  </p>
                </div>

                <form onSubmit={handleSearchAddress} className="mt-3 flex gap-2">
                  <div className="relative flex-1">
                    <Search className="absolute left-3.5 top-2.5 h-4 w-4 text-ink-muted" />
                    <input
                      value={addrQuery}
                      onChange={(e) => setAddrQuery(e.target.value)}
                      placeholder="Search address (OpenStreetMap Nominatim)..."
                      className="w-full rounded-xl border border-line bg-cream/40 py-2 pl-10 pr-3 text-xs outline-none focus:border-brand focus:bg-white"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={searchingAddr}
                    className="rounded-xl bg-brand px-4 py-2 text-xs font-semibold text-white hover:bg-brand-dark disabled:opacity-60"
                  >
                    {searchingAddr ? "Searching..." : "Search"}
                  </button>
                </form>

                {addrResults.length > 0 && (
                  <div className="mt-2 divide-y divide-line rounded-xl border border-line bg-white">
                    {addrResults.map((item, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => selectAddress(item)}
                        className="w-full px-3.5 py-2.5 text-left text-xs transition hover:bg-cream"
                      >
                        <p className="font-medium text-ink">{item.display_name}</p>
                        <p className="font-mono text-[10px] text-ink-muted">
                          {item.lat.toFixed(4)}, {item.lng.toFixed(4)}
                        </p>
                      </button>
                    ))}
                  </div>
                )}

                <input
                  value={deliveryInstructions}
                  onChange={(e) => {
                    setDeliveryInstructions(e.target.value);
                    setPreview(null);
                  }}
                  placeholder="Delivery instructions (optional, e.g., leave at security gate)"
                  className="mt-3 w-full rounded-xl border border-line bg-cream/40 px-3.5 py-2 text-xs outline-none focus:border-brand focus:bg-white"
                />

                {routeData && (
                  <div className="mt-4">
                    <DeliveryMap
                      restaurant={{
                        lat: routeData.restaurant.lat,
                        lng: routeData.restaurant.lng,
                        label: routeData.restaurant.name,
                      }}
                      destination={{
                        lat: routeData.destination.lat,
                        lng: routeData.destination.lng,
                        label: routeData.destination.label,
                      }}
                      polyline={routeData.polyline}
                      distanceKm={routeData.distance_km}
                      travelMinutes={routeData.travel_minutes}
                      routeSource={routeData.route_source}
                      notice={routeData.notice}
                      directionsUrl={routeData.restaurant.directions_url}
                      heightClass="h-56"
                    />
                  </div>
                )}
              </section>

              {/* Payment Method Selector */}
              <section className="rounded-3xl border border-line bg-white p-6 shadow-soft">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-base font-bold text-ink">Payment Method</h2>
                  <span className="rounded-full border border-line bg-cream px-2.5 py-0.5 text-[10px] font-semibold uppercase text-ink-muted">
                    {payConfig?.razorpay_configured
                      ? `Razorpay ${payConfig.mode} mode`
                      : "COD active · Razorpay awaiting keys"}
                  </span>
                </div>

                {!payConfig?.razorpay_configured && (
                  <p className="mt-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-900">
                    Online methods (UPI, Cards, Net Banking) require <code>RAZORPAY_KEY_ID</code> and{" "}
                    <code>RAZORPAY_KEY_SECRET</code> in backend <code>.env</code> (Test Mode). Cash on
                    Delivery is ready right now.
                  </p>
                )}

                <div className="mt-4 space-y-2.5">
                  {(payConfig?.supported_methods || []).map((m) => {
                    const Icon = METHOD_ICON[m.id] || CreditCard;
                    const active = selectedMethod === m.id;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        disabled={!m.available}
                        onClick={() => setSelectedMethod(m.id)}
                        className={cn(
                          "flex w-full items-center justify-between rounded-2xl border p-3.5 text-left transition",
                          active
                            ? "border-brand bg-brand-accent-soft/60"
                            : "border-line bg-cream/30 hover:border-brand/35",
                          !m.available && "cursor-not-allowed opacity-55"
                        )}
                      >
                        <div className="flex items-center gap-3">
                          <span
                            className={cn(
                              "flex h-9 w-9 items-center justify-center rounded-xl",
                              active ? "bg-brand text-brand-accent" : "bg-white text-brand border border-line"
                            )}
                          >
                            <Icon className="h-4 w-4" />
                          </span>
                          <div>
                            <p className="text-sm font-semibold text-ink">{m.label}</p>
                            <p className="text-[11px] text-ink-muted">{m.description}</p>
                          </div>
                        </div>
                        <span className="text-[11px] font-semibold text-brand">
                          {active ? "Selected" : m.available ? "Select" : "Needs key"}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </section>
            </div>

            {/* Right Column: Order Summary & Confirm */}
            <aside className="lg:col-span-5">
              <div className="sticky top-24 rounded-3xl border border-line bg-white p-6 shadow-card">
                <h2 className="text-base font-bold text-ink">Order Summary</h2>
                <p className="text-xs text-ink-muted">{cart.restaurant_name}</p>

                <div className="mt-4 space-y-3 divide-y divide-line">
                  {cart.items.map((item) => (
                    <div key={item.dish_id} className="flex items-center gap-3 pt-3 first:pt-0">
                      {item.dish_image_url ? (
                        <img
                          src={item.dish_image_url}
                          alt={item.dish_name}
                          className="h-11 w-11 rounded-xl border border-line object-cover"
                        />
                      ) : (
                        <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-line bg-cream text-ink-muted">
                          <Utensils className="h-4 w-4" />
                        </div>
                      )}
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-xs font-semibold text-ink">{item.dish_name}</p>
                        <p className="text-[11px] text-ink-muted">
                          {item.quantity} × {formatINR(item.unit_price)}
                        </p>
                      </div>
                      <span className="text-xs font-bold text-ink">
                        {formatINR(item.line_total)}
                      </span>
                    </div>
                  ))}
                </div>

                {/* Apply Coupon */}
                <div className="mt-4 rounded-2xl border border-line bg-cream/40 p-3.5">
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink">
                      <Tag className="h-3.5 w-3.5 text-brand" />
                      Apply Coupon
                    </span>
                    <Link href="/offers" className="text-[11px] font-semibold text-brand hover:underline">
                      View offers
                    </Link>
                  </div>
                  {cart.coupon_code ? (
                    <div className="mt-2 flex items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs">
                      <span className="font-mono font-bold text-emerald-800">
                        {cart.coupon_code} (−{formatINR(cart.coupon_discount ?? 0)})
                      </span>
                      <button
                        type="button"
                        disabled={couponBusy}
                        onClick={handleRemoveCoupon}
                        className="font-semibold text-red-700 hover:underline"
                      >
                        Remove
                      </button>
                    </div>
                  ) : (
                    <div className="mt-2 flex gap-2">
                      <input
                        value={couponInput}
                        onChange={(e) => setCouponInput(e.target.value.toUpperCase())}
                        placeholder="Enter code (e.g. WELCOME10)"
                        className="min-w-0 flex-1 rounded-xl border border-line bg-white px-3 py-1.5 text-xs uppercase outline-none focus:border-brand"
                      />
                      <button
                        type="button"
                        disabled={couponBusy || !couponInput.trim()}
                        onClick={handleApplyCoupon}
                        className="rounded-xl bg-brand px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-brand-dark disabled:opacity-50"
                      >
                        Apply
                      </button>
                    </div>
                  )}
                </div>

                {/* Loyalty Points Redemption */}
                {loyalty && (
                  <div className="mt-3 flex items-center justify-between gap-2 rounded-2xl border border-line bg-cream/40 p-3.5">
                    <div className="min-w-0">
                      <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink">
                        <Gift className="h-3.5 w-3.5 text-brand" />
                        {loyalty.points_balance} Reward Points
                      </p>
                      <p className="text-[11px] text-ink-muted">{loyalty.redeem_rule}</p>
                    </div>
                    <button
                      type="button"
                      disabled={
                        loyaltyBusy ||
                        ((cart.loyalty_points_redeemed ?? 0) === 0 &&
                          loyalty.points_balance < loyalty.redeem_points_block)
                      }
                      onClick={handleToggleLoyalty}
                      className={cn(
                        "shrink-0 rounded-full px-3.5 py-1.5 text-xs font-semibold transition disabled:opacity-45",
                        (cart.loyalty_points_redeemed ?? 0) > 0
                          ? "border border-red-200 bg-red-50 text-red-700"
                          : "border border-brand/30 bg-brand-accent-soft text-brand hover:bg-brand hover:text-white"
                      )}
                    >
                      {(cart.loyalty_points_redeemed ?? 0) > 0 ? "Remove" : `Redeem ${loyalty.redeem_points_block}`}
                    </button>
                  </div>
                )}

                <div className="mt-4 space-y-1.5 border-t border-line pt-4 text-xs text-ink-muted">
                  <div className="flex justify-between">
                    <span>Subtotal</span>
                    <span className="text-ink">{formatINR(cart.subtotal)}</span>
                  </div>
                  {(cart.coupon_discount ?? 0) > 0 && (
                    <div className="flex justify-between font-medium text-emerald-700">
                      <span>Coupon ({cart.coupon_code})</span>
                      <span>−{formatINR(cart.coupon_discount ?? 0)}</span>
                    </div>
                  )}
                  {(cart.loyalty_discount ?? 0) > 0 && (
                    <div className="flex justify-between font-medium text-emerald-700">
                      <span>Reward points ({cart.loyalty_points_redeemed} pts)</span>
                      <span>−{formatINR(cart.loyalty_discount ?? 0)}</span>
                    </div>
                  )}
                  <div className="flex justify-between">
                    <span>Delivery fee</span>
                    <span className="text-ink">{formatINR(cart.delivery_fee)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Platform fee & taxes</span>
                    <span className="text-ink">{formatINR(cart.platform_fee + cart.taxes)}</span>
                  </div>
                  <div className="flex justify-between border-t border-line pt-2.5 text-base font-bold text-ink">
                    <span>Final Payable</span>
                    <span>{formatINR(cart.total)}</span>
                  </div>
                </div>

                <div className="mt-4 flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-[11px] font-medium text-emerald-800">
                  <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-600" />
                  Backend-verified total, diet ({user.diet}), & allergen safety.
                </div>

                {cart.requires_high_value_ack && (
                  <label className="mt-3 flex cursor-pointer items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">
                    <input
                      type="checkbox"
                      checked={hvAck}
                      onChange={(e) => setHvAck(e.target.checked)}
                      className="mt-0.5 h-4 w-4"
                    />
                    <span>
                      <AlertTriangle className="mr-1 inline h-3.5 w-3.5 text-amber-600" />
                      <strong>High-value order (&gt; ₹2,000):</strong> I acknowledge this total and confirm placing it.
                    </span>
                  </label>
                )}

                <button
                  type="button"
                  onClick={handlePayAndPlace}
                  disabled={busy || !cart.validation_ok || (cart.requires_high_value_ack && !hvAck)}
                  className="mt-5 w-full rounded-full bg-brand py-3 text-sm font-semibold text-white shadow-soft transition hover:bg-brand-dark disabled:opacity-50"
                >
                  {busy
                    ? "Processing securely..."
                    : selectedMethod === "cod"
                    ? `Confirm Order (COD) · ${formatINR(cart.total)}`
                    : `Confirm & Pay · ${formatINR(cart.total)}`}
                </button>
              </div>
            </aside>
          </div>
        )}
      </main>
    </div>
  );
}
