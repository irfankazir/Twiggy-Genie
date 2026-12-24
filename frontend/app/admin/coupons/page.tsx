"use client";

import { useCallback, useEffect, useState } from "react";
import { Plus, ShieldAlert, Tag, ToggleLeft, ToggleRight } from "lucide-react";
import { Navbar } from "@/components/Navbar";
import { useApp } from "@/components/AppProvider";
import { adminCouponsApi } from "@/lib/api";
import type { Coupon } from "@/types";
import { formatINR } from "@/lib/utils";

export default function AdminCouponsPage() {
  const { user, loadingAuth, showToast } = useApp();
  const [coupons, setCoupons] = useState<Coupon[]>([]);
  const [forbidden, setForbidden] = useState(false);
  const [loading, setLoading] = useState(true);

  const [code, setCode] = useState("");
  const [description, setDescription] = useState("");
  const [discountType, setDiscountType] = useState("percentage");
  const [discountValue, setDiscountValue] = useState(10);
  const [minOrder, setMinOrder] = useState(200);
  const [maxDiscount, setMaxDiscount] = useState(100);
  const [usageLimit, setUsageLimit] = useState(200);
  const [perUserLimit, setPerUserLimit] = useState(1);
  const [restaurantsCsv, setRestaurantsCsv] = useState("");
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await adminCouponsApi.list();
      setCoupons(res.coupons || []);
      setForbidden(false);
    } catch (err: unknown) {
      const status = (err as { status?: number })?.status;
      if (status === 403 || status === 401) setForbidden(true);
      else showToast("Could not load admin coupons.", "error");
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    if (!loadingAuth) load();
  }, [loadingAuth, load]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    try {
      await adminCouponsApi.create({
        code: code.trim().toUpperCase(),
        description: description.trim(),
        discount_type: discountType,
        discount_value: Number(discountValue),
        minimum_order_amount: Number(minOrder),
        maximum_discount: maxDiscount > 0 ? Number(maxDiscount) : null,
        usage_limit: usageLimit > 0 ? Number(usageLimit) : null,
        per_user_limit: Number(perUserLimit) || 1,
        applicable_restaurant_ids: restaurantsCsv
          .split(",")
          .map((s) => s.trim().toUpperCase())
          .filter(Boolean),
        is_active: true,
      });
      setCode("");
      setDescription("");
      setRestaurantsCsv("");
      showToast("Coupon created!", "success");
      await load();
    } catch (err: unknown) {
      showToast((err as { message?: string })?.message || "Creation failed.", "error");
    } finally {
      setCreating(false);
    }
  };

  const toggleActive = async (c: Coupon) => {
    try {
      await adminCouponsApi.update(c.coupon_id, { is_active: !c.is_active });
      await load();
    } catch {
      showToast("Could not toggle coupon status.", "error");
    }
  };

  return (
    <div className="min-h-screen bg-cream">
      <Navbar />
      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:px-8">
        <div className="flex items-center gap-2.5">
          <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-brand text-brand-accent">
            <Tag className="h-5 w-5" />
          </span>
          <div>
            <h1 className="text-2xl font-bold text-ink">Admin Coupon Management</h1>
            <p className="text-xs text-ink-muted">Role-protected console for creating & tracking offers.</p>
          </div>
        </div>

        {loading ? (
          <div className="mt-8 h-40 animate-pulse rounded-3xl bg-white" />
        ) : !user || forbidden ? (
          <div className="mt-8 rounded-3xl border border-amber-200 bg-amber-50 p-10 text-center">
            <ShieldAlert className="mx-auto h-10 w-10 text-amber-600" />
            <h2 className="mt-3 text-lg font-bold text-amber-950">Admin Access Required</h2>
            <p className="mt-1 text-sm text-amber-900/80">
              Sign in with an administrator account (configured via <code>ADMIN_EMAILS</code> or{" "}
              <code>users.is_admin=true</code>) to manage coupons.
            </p>
          </div>
        ) : (
          <div className="mt-7 space-y-8">
            <form
              onSubmit={handleCreate}
              className="grid grid-cols-1 gap-4 rounded-3xl border border-line bg-white p-6 shadow-card sm:grid-cols-3"
            >
              <h2 className="sm:col-span-3 flex items-center gap-2 text-base font-bold text-ink">
                <Plus className="h-4 w-4 text-brand" /> Create New Coupon
              </h2>
              <input
                required
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="CODE (e.g. SAVE75)"
                className="rounded-xl border border-line bg-cream/40 px-3 py-2 text-sm uppercase outline-none focus:border-brand"
              />
              <input
                required
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Description"
                className="sm:col-span-2 rounded-xl border border-line bg-cream/40 px-3 py-2 text-sm outline-none focus:border-brand"
              />
              <select
                value={discountType}
                onChange={(e) => setDiscountType(e.target.value)}
                className="rounded-xl border border-line bg-cream/40 px-3 py-2 text-sm outline-none focus:border-brand"
              >
                <option value="percentage">Percentage (%)</option>
                <option value="fixed">Fixed Amount (₹)</option>
                <option value="free_delivery">Free Delivery</option>
                <option value="first_order">First Order (%)</option>
              </select>
              <input
                type="number"
                value={discountValue}
                onChange={(e) => setDiscountValue(Number(e.target.value))}
                placeholder="Discount value"
                className="rounded-xl border border-line bg-cream/40 px-3 py-2 text-sm outline-none focus:border-brand"
              />
              <input
                type="number"
                value={minOrder}
                onChange={(e) => setMinOrder(Number(e.target.value))}
                placeholder="Min order (₹)"
                className="rounded-xl border border-line bg-cream/40 px-3 py-2 text-sm outline-none focus:border-brand"
              />
              <input
                type="number"
                value={maxDiscount}
                onChange={(e) => setMaxDiscount(Number(e.target.value))}
                placeholder="Max discount (₹)"
                className="rounded-xl border border-line bg-cream/40 px-3 py-2 text-sm outline-none focus:border-brand"
              />
              <input
                type="number"
                value={usageLimit}
                onChange={(e) => setUsageLimit(Number(e.target.value))}
                placeholder="Global usage limit"
                className="rounded-xl border border-line bg-cream/40 px-3 py-2 text-sm outline-none focus:border-brand"
              />
              <input
                type="number"
                value={perUserLimit}
                onChange={(e) => setPerUserLimit(Number(e.target.value))}
                placeholder="Per-user limit"
                className="rounded-xl border border-line bg-cream/40 px-3 py-2 text-sm outline-none focus:border-brand"
              />
              <input
                value={restaurantsCsv}
                onChange={(e) => setRestaurantsCsv(e.target.value)}
                placeholder="Restaurant IDs (optional, e.g. R001,R031)"
                className="sm:col-span-2 rounded-xl border border-line bg-cream/40 px-3 py-2 text-sm outline-none focus:border-brand"
              />
              <button
                type="submit"
                disabled={creating}
                className="rounded-full bg-brand px-5 py-2 text-sm font-semibold text-white hover:bg-brand-dark disabled:opacity-60"
              >
                {creating ? "Creating..." : "Create Coupon"}
              </button>
            </form>

            <div className="overflow-x-auto rounded-3xl border border-line bg-white shadow-soft">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-line bg-cream/60 text-ink-muted">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Code</th>
                    <th className="px-4 py-3 font-semibold">Type / Value</th>
                    <th className="px-4 py-3 font-semibold">Used</th>
                    <th className="px-4 py-3 font-semibold">Discounts Granted</th>
                    <th className="px-4 py-3 font-semibold">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {coupons.map((c) => (
                    <tr key={c.coupon_id}>
                      <td className="px-4 py-3">
                        <p className="font-mono font-bold text-brand">{c.code}</p>
                        <p className="text-[11px] text-ink-muted">{c.description}</p>
                      </td>
                      <td className="px-4 py-3 text-ink">
                        {c.discount_type} · {c.discount_value}
                      </td>
                      <td className="px-4 py-3 text-ink">
                        {c.total_used ?? 0} / {c.usage_limit ?? "∞"}
                      </td>
                      <td className="px-4 py-3 font-semibold text-emerald-700">
                        {formatINR(c.total_discount_granted ?? 0)}
                      </td>
                      <td className="px-4 py-3">
                        <button
                          type="button"
                          onClick={() => toggleActive(c)}
                          className="inline-flex items-center gap-1 font-semibold text-ink"
                        >
                          {c.is_active ? (
                            <ToggleRight className="h-5 w-5 text-emerald-600" />
                          ) : (
                            <ToggleLeft className="h-5 w-5 text-ink-muted" />
                          )}
                          {c.is_active ? "Active" : "Inactive"}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
