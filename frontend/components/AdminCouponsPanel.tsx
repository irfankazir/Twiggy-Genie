"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Edit3, Plus, Search, ToggleLeft, ToggleRight, X } from "lucide-react";
import { API_BASE, getStoredToken } from "@/lib/api";
import { cn, formatINR } from "@/lib/utils";

async function adminReq<T>(path: string, init?: RequestInit): Promise<T> {
  const token = getStoredToken();
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(init?.headers || {}),
    },
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.detail?.message || body.detail || `HTTP ${res.status}`);
  }
  return res.json();
}

export function AdminCouponsPanel({ onToast }: { onToast: (msg: string) => void }) {
  const [coupons, setCoupons] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "inactive">("all");
  const [typeFilter, setTypeFilter] = useState("");

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<any | null>(null);
  const [saving, setSaving] = useState(false);
  const [formErr, setFormErr] = useState("");

  const [code, setCode] = useState("");
  const [description, setDescription] = useState("");
  const [discountType, setDiscountType] = useState("percentage");
  const [discountValue, setDiscountValue] = useState("10");
  const [minOrder, setMinOrder] = useState("200");
  const [maxDiscount, setMaxDiscount] = useState("100");
  const [usageLimit, setUsageLimit] = useState("200");
  const [perUserLimit, setPerUserLimit] = useState("1");
  const [restaurantsCsv, setRestaurantsCsv] = useState("");
  const [expiryDate, setExpiryDate] = useState("");
  const [isActive, setIsActive] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await adminReq<{ coupons: any[] }>("/api/admin/coupons");
      setCoupons(res.coupons || []);
    } catch {
      onToast("Could not load coupons.");
    } finally {
      setLoading(false);
    }
  }, [onToast]);

  useEffect(() => {
    load();
  }, [load]);

  const stats = useMemo(
    () => ({
      total: coupons.length,
      active: coupons.filter((c) => c.is_active).length,
      used: coupons.reduce((acc, c) => acc + Number(c.total_used || 0), 0),
      granted: coupons.reduce((acc, c) => acc + Number(c.total_discount_granted || 0), 0),
    }),
    [coupons]
  );

  const filtered = useMemo(() => {
    let rows = [...coupons];
    if (statusFilter === "active") rows = rows.filter((c) => c.is_active);
    if (statusFilter === "inactive") rows = rows.filter((c) => !c.is_active);
    if (typeFilter) rows = rows.filter((c) => c.discount_type === typeFilter);
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      rows = rows.filter(
        (c) => (c.code || "").toLowerCase().includes(q) || (c.description || "").toLowerCase().includes(q)
      );
    }
    return rows;
  }, [coupons, statusFilter, typeFilter, search]);

  const openCreate = () => {
    setEditing(null);
    setCode("");
    setDescription("");
    setDiscountType("percentage");
    setDiscountValue("10");
    setMinOrder("200");
    setMaxDiscount("100");
    setUsageLimit("200");
    setPerUserLimit("1");
    setRestaurantsCsv("");
    setExpiryDate("");
    setIsActive(true);
    setFormErr("");
    setModalOpen(true);
  };

  const openEdit = (c: any) => {
    setEditing(c);
    setCode(c.code);
    setDescription(c.description);
    setDiscountType(c.discount_type);
    setDiscountValue(String(c.discount_value));
    setMinOrder(String(c.minimum_order_amount));
    setMaxDiscount(c.maximum_discount !== null && c.maximum_discount !== undefined ? String(c.maximum_discount) : "");
    setUsageLimit(c.usage_limit !== null && c.usage_limit !== undefined ? String(c.usage_limit) : "");
    setPerUserLimit(String(c.per_user_limit || 1));
    setRestaurantsCsv((c.applicable_restaurant_ids || []).join(", "));
    setExpiryDate(c.expiry_date ? String(c.expiry_date).slice(0, 10) : "");
    setIsActive(Boolean(c.is_active));
    setFormErr("");
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFormErr("");
    try {
      const payload: Record<string, unknown> = {
        description: description.trim(),
        discount_type: discountType,
        discount_value: Number(discountValue),
        minimum_order_amount: Number(minOrder),
        maximum_discount: maxDiscount.trim() !== "" ? Number(maxDiscount) : null,
        usage_limit: usageLimit.trim() !== "" ? Number(usageLimit) : null,
        per_user_limit: Number(perUserLimit) || 1,
        applicable_restaurant_ids: restaurantsCsv
          .split(",")
          .map((x) => x.trim().toUpperCase())
          .filter(Boolean),
        is_active: isActive,
      };
      if (expiryDate) payload.expiry_date = `${expiryDate}T23:59:59Z`;

      if (editing) {
        await adminReq(`/api/admin/coupons/${encodeURIComponent(editing.coupon_id)}`, {
          method: "PUT",
          body: JSON.stringify(payload),
        });
        onToast(`Updated coupon ${editing.code}.`);
      } else {
        payload.code = code.trim().toUpperCase();
        await adminReq("/api/admin/coupons", {
          method: "POST",
          body: JSON.stringify(payload),
        });
        onToast(`Created coupon ${String(payload.code)}.`);
      }
      setModalOpen(false);
      await load();
    } catch (err: unknown) {
      setFormErr((err as Error).message || "Could not save coupon.");
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async (c: any) => {
    try {
      await adminReq(`/api/admin/coupons/${encodeURIComponent(c.coupon_id)}`, {
        method: "PUT",
        body: JSON.stringify({ is_active: !c.is_active }),
      });
      onToast(`${c.code} marked ${!c.is_active ? "active" : "inactive"}.`);
      await load();
    } catch {
      onToast("Could not update coupon status.");
    }
  };

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          { label: "Total Coupons", value: stats.total },
          { label: "Active", value: stats.active },
          { label: "Total Redemptions", value: stats.used },
          { label: "Discounts Granted", value: formatINR(stats.granted) },
        ].map((k) => (
          <div key={k.label} className="rounded-2xl border border-line bg-white p-4 shadow-soft">
            <p className="text-[11px] font-medium text-ink-muted">{k.label}</p>
            <p className="mt-1 text-xl font-bold text-ink">{loading ? "—" : k.value}</p>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap gap-2">
          <div className="relative">
            <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-ink-muted" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search code or description..."
              className="rounded-xl border border-line bg-white py-2 pl-9 pr-3 text-xs outline-none focus:border-brand"
            />
          </div>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as "all" | "active" | "inactive")}
            className="rounded-xl border border-line bg-white px-3 py-2 text-xs outline-none"
          >
            <option value="all">All Status</option>
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
          </select>
          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            className="rounded-xl border border-line bg-white px-3 py-2 text-xs outline-none"
          >
            <option value="">All Types</option>
            <option value="percentage">Percentage</option>
            <option value="fixed">Fixed</option>
            <option value="free_delivery">Free Delivery</option>
            <option value="first_order">First Order</option>
          </select>
        </div>

        <button
          onClick={openCreate}
          className="inline-flex items-center gap-1.5 rounded-full bg-brand px-4 py-2 text-xs font-semibold text-white hover:bg-brand-dark"
        >
          <Plus className="h-3.5 w-3.5 text-brand-accent" />
          Create Coupon
        </button>
      </div>

      <div className="overflow-x-auto rounded-3xl border border-line bg-white shadow-soft">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-line bg-cream/60 text-ink-muted">
            <tr>
              <th className="px-4 py-3">Code</th>
              <th className="px-4 py-3">Discount</th>
              <th className="px-4 py-3">Min Order</th>
              <th className="px-4 py-3">Used</th>
              <th className="px-4 py-3">Granted</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3 text-right">Edit</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {filtered.map((c) => (
              <tr key={c.coupon_id}>
                <td className="px-4 py-3">
                  <p className="font-mono font-bold text-brand">{c.code}</p>
                  <p className="text-[11px] text-ink-muted">{c.description}</p>
                </td>
                <td className="px-4 py-3">{c.discount_type} · {c.discount_value}</td>
                <td className="px-4 py-3">{formatINR(c.minimum_order_amount)}</td>
                <td className="px-4 py-3">{c.total_used ?? 0} / {c.usage_limit ?? "∞"}</td>
                <td className="px-4 py-3 font-semibold text-emerald-700">{formatINR(c.total_discount_granted ?? 0)}</td>
                <td className="px-4 py-3">
                  <button onClick={() => toggleActive(c)} className="inline-flex items-center gap-1 font-semibold">
                    {c.is_active ? <ToggleRight className="h-5 w-5 text-emerald-600" /> : <ToggleLeft className="h-5 w-5 text-ink-muted" />}
                    {c.is_active ? "Active" : "Inactive"}
                  </button>
                </td>
                <td className="px-4 py-3 text-right">
                  <button onClick={() => openEdit(c)} className="rounded-lg border border-line bg-white p-1.5 text-ink-muted hover:text-brand">
                    <Edit3 className="h-3.5 w-3.5" />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {modalOpen && (
        <div className="fixed inset-0 z-[1200] flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]">
          <form onSubmit={handleSave} className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-3xl border border-line bg-white p-6 shadow-2xl space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-ink">{editing ? `Edit ${editing.code}` : "Create Coupon"}</h3>
              <button type="button" onClick={() => setModalOpen(false)}><X className="h-4 w-4" /></button>
            </div>
            {formErr && <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">{formErr}</div>}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {!editing && (
                <input required value={code} onChange={(e) => setCode(e.target.value)} placeholder="CODE (e.g. SAVE50)" className="rounded-xl border border-line bg-cream/40 px-3 py-2 text-xs uppercase outline-none focus:border-brand" />
              )}
              <select value={discountType} onChange={(e) => setDiscountType(e.target.value)} className="rounded-xl border border-line bg-cream/40 px-3 py-2 text-xs outline-none">
                <option value="percentage">Percentage (%)</option>
                <option value="fixed">Fixed (₹)</option>
                <option value="free_delivery">Free Delivery</option>
                <option value="first_order">First Order (%)</option>
              </select>
              <input required value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Description" className="sm:col-span-2 rounded-xl border border-line bg-cream/40 px-3 py-2 text-xs outline-none focus:border-brand" />
              <input type="number" value={discountValue} onChange={(e) => setDiscountValue(e.target.value)} placeholder="Value" className="rounded-xl border border-line bg-cream/40 px-3 py-2 text-xs outline-none" />
              <input type="number" value={minOrder} onChange={(e) => setMinOrder(e.target.value)} placeholder="Min Order ₹" className="rounded-xl border border-line bg-cream/40 px-3 py-2 text-xs outline-none" />
              <input type="number" value={maxDiscount} onChange={(e) => setMaxDiscount(e.target.value)} placeholder="Max Discount ₹" className="rounded-xl border border-line bg-cream/40 px-3 py-2 text-xs outline-none" />
              <input type="number" value={usageLimit} onChange={(e) => setUsageLimit(e.target.value)} placeholder="Global Limit" className="rounded-xl border border-line bg-cream/40 px-3 py-2 text-xs outline-none" />
              <input type="number" value={perUserLimit} onChange={(e) => setPerUserLimit(e.target.value)} placeholder="Per-User Limit" className="rounded-xl border border-line bg-cream/40 px-3 py-2 text-xs outline-none" />
              <input type="date" value={expiryDate} onChange={(e) => setExpiryDate(e.target.value)} className="rounded-xl border border-line bg-cream/40 px-3 py-2 text-xs outline-none" />
              <input value={restaurantsCsv} onChange={(e) => setRestaurantsCsv(e.target.value)} placeholder="Restaurant IDs (e.g. R001, R031)" className="sm:col-span-2 rounded-xl border border-line bg-cream/40 px-3 py-2 text-xs outline-none" />
            </div>

            <label className="flex items-center gap-2 text-xs font-medium text-ink">
              <input type="checkbox" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} />
              Active immediately
            </label>

            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setModalOpen(false)} className="rounded-full border border-line bg-cream px-4 py-2 text-xs font-semibold">Cancel</button>
              <button type="submit" disabled={saving} className={cn("rounded-full bg-brand px-5 py-2 text-xs font-semibold text-white hover:bg-brand-dark disabled:opacity-50")}>
                {saving ? "Saving..." : editing ? "Save Changes" : "Create Coupon"}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
