"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Edit3, Plus, Search, Trash2, Utensils, X } from "lucide-react";
import { API_BASE, getStoredToken } from "@/lib/api";
import { ALLERGENS, cn, formatINR } from "@/lib/utils";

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

export function AdminMenuPanel({ onToast }: { onToast: (msg: string) => void }) {
  const [restaurants, setRestaurants] = useState<{ id: string; name: string; city: string }[]>([]);
  const [selectedRestId, setSelectedRestId] = useState<string>("");
  const [dishes, setDishes] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  const [search, setSearch] = useState("");
  const [dietFilter, setDietFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [page, setPage] = useState(1);
  const pageSize = 15;

  // Modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [editingDish, setEditingDish] = useState<any | null>(null);
  const [saving, setSaving] = useState(false);
  const [formErr, setFormErr] = useState("");

  const [formRestId, setFormRestId] = useState("R001");
  const [name, setName] = useState("");
  const [price, setPrice] = useState("249");
  const [vegType, setVegType] = useState<"veg" | "egg" | "nonveg">("veg");
  const [jainFriendly, setJainFriendly] = useState(false);
  const [spiceLevel, setSpiceLevel] = useState(2);
  const [prepMinutes, setPrepMinutes] = useState(18);
  const [allergens, setAllergens] = useState<string[]>([]);
  const [stockQty, setStockQty] = useState("");
  const [isAvailable, setIsAvailable] = useState(true);

  // Delete confirmation
  const [deleteTarget, setDeleteTarget] = useState<any | null>(null);

  useEffect(() => {
    adminReq<{ restaurants: any[] }>("/api/admin/restaurants")
      .then((r) => setRestaurants(r.restaurants || []))
      .catch(() => {});
  }, []);

  const loadDishes = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ limit: "500" });
      if (selectedRestId) qs.set("restaurant_id", selectedRestId);
      const res = await adminReq<{ items: any[] }>(`/api/inventory?${qs.toString()}`);
      setDishes(res.items || []);
    } catch {
      onToast("Could not load menu items.");
    } finally {
      setLoading(false);
    }
  }, [selectedRestId, onToast]);

  useEffect(() => {
    loadDishes();
  }, [loadDishes]);

  const filtered = useMemo(() => {
    let rows = [...dishes];
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      rows = rows.filter(
        (d) =>
          (d.dish_name || "").toLowerCase().includes(q) ||
          (d.dish_id || "").toLowerCase().includes(q)
      );
    }
    if (dietFilter) rows = rows.filter((d) => d.veg_type === dietFilter);
    if (statusFilter) rows = rows.filter((d) => d.status === statusFilter);
    return rows;
  }, [dishes, search, dietFilter, statusFilter]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const paged = filtered.slice((page - 1) * pageSize, page * pageSize);

  const openAdd = () => {
    setEditingDish(null);
    setFormRestId(selectedRestId || restaurants[0]?.id || "R001");
    setName("");
    setPrice("249");
    setVegType("veg");
    setJainFriendly(false);
    setSpiceLevel(2);
    setPrepMinutes(18);
    setAllergens([]);
    setStockQty("");
    setIsAvailable(true);
    setFormErr("");
    setModalOpen(true);
  };

  const openEdit = (d: any) => {
    setEditingDish(d);
    setFormRestId(d.restaurant_id);
    setName(d.dish_name);
    setPrice(String(d.price));
    setVegType(d.veg_type === "egg" || d.veg_type === "nonveg" ? d.veg_type : "veg");
    setJainFriendly(Boolean(d.jain_friendly));
    setSpiceLevel(Number(d.spice_level ?? 2));
    setPrepMinutes(Number(d.prep_minutes ?? 18));
    setAllergens(Array.isArray(d.allergens) ? d.allergens : []);
    setStockQty(d.available_quantity === null || d.available_quantity === undefined ? "" : String(d.available_quantity));
    setIsAvailable(Boolean(d.is_available));
    setFormErr("");
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (name.trim().length < 2) {
      setFormErr("Dish name must be at least 2 characters.");
      return;
    }
    const p = Number(price);
    if (!Number.isFinite(p) || p <= 0) {
      setFormErr("Price must be a positive number.");
      return;
    }
    setSaving(true);
    setFormErr("");
    try {
      const payload: Record<string, unknown> = {
        name: name.trim(),
        price: p,
        veg_type: vegType,
        jain_friendly: vegType === "veg" ? jainFriendly : false,
        spice_level: Number(spiceLevel),
        prep_minutes: Number(prepMinutes) || 18,
        allergens,
        is_available: isAvailable,
      };
      if (stockQty.trim() !== "") {
        const sq = parseInt(stockQty.trim(), 10);
        if (Number.isNaN(sq) || sq < 0) {
          setFormErr("Stock quantity must be an integer >= 0.");
          setSaving(false);
          return;
        }
        payload.stock_quantity = sq;
      }

      if (editingDish) {
        await adminReq(`/api/admin/dishes/${encodeURIComponent(editingDish.dish_id)}`, {
          method: "PUT",
          body: JSON.stringify(payload),
        });
        onToast(`Updated '${name.trim()}'!`);
      } else {
        await adminReq(`/api/admin/restaurants/${encodeURIComponent(formRestId)}/dishes`, {
          method: "POST",
          body: JSON.stringify(payload),
        });
        onToast(`Added '${name.trim()}' to ${formRestId}!`);
      }
      setModalOpen(false);
      await loadDishes();
    } catch (err: unknown) {
      setFormErr((err as Error).message || "Could not save dish.");
    } finally {
      setSaving(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      await adminReq(`/api/admin/dishes/${encodeURIComponent(deleteTarget.dish_id)}`, {
        method: "DELETE",
      });
      onToast(`Deactivated '${deleteTarget.dish_name}'.`);
      setDeleteTarget(null);
      await loadDishes();
    } catch (err: unknown) {
      onToast((err as Error).message || "Could not deactivate dish.");
    }
  };

  const toggleAvail = async (d: any) => {
    try {
      await adminReq(`/api/admin/inventory/${encodeURIComponent(d.dish_id)}`, {
        method: "PUT",
        body: JSON.stringify({ is_available: !d.is_available }),
      });
      onToast(`${d.dish_name} marked ${!d.is_available ? "Available" : "Unavailable"}.`);
      await loadDishes();
    } catch (err: unknown) {
      onToast((err as Error).message || "Could not update availability.");
    }
  };

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <select
            value={selectedRestId}
            onChange={(e) => { setSelectedRestId(e.target.value); setPage(1); }}
            className="rounded-xl border border-line bg-white px-3 py-2 text-xs font-medium outline-none focus:border-brand"
          >
            <option value="">All Restaurants</option>
            {restaurants.map((r) => (
              <option key={r.id} value={r.id}>
                {r.id} — {r.name}
              </option>
            ))}
          </select>

          <div className="relative">
            <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-ink-muted" />
            <input
              value={search}
              onChange={(e) => { setSearch(e.target.value); setPage(1); }}
              placeholder="Search dish name or ID..."
              className="rounded-xl border border-line bg-white py-2 pl-9 pr-3 text-xs outline-none focus:border-brand"
            />
          </div>

          <select
            value={dietFilter}
            onChange={(e) => { setDietFilter(e.target.value); setPage(1); }}
            className="rounded-xl border border-line bg-white px-3 py-2 text-xs outline-none"
          >
            <option value="">All Diets</option>
            <option value="veg">Veg</option>
            <option value="egg">Eggetarian</option>
            <option value="nonveg">Non-Veg</option>
          </select>

          <select
            value={statusFilter}
            onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }}
            className="rounded-xl border border-line bg-white px-3 py-2 text-xs outline-none"
          >
            <option value="">All Stock Status</option>
            <option value="available">Available</option>
            <option value="low_stock">Low Stock</option>
            <option value="out_of_stock">Out of Stock</option>
            <option value="unavailable">Unavailable</option>
          </select>
        </div>

        <button
          onClick={openAdd}
          className="inline-flex items-center gap-1.5 rounded-full bg-brand px-4 py-2 text-xs font-semibold text-white hover:bg-brand-dark"
        >
          <Plus className="h-3.5 w-3.5 text-brand-accent" />
          Add New Dish
        </button>
      </div>

      {/* Table */}
      <div className="overflow-x-auto rounded-3xl border border-line bg-white shadow-soft">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-line bg-cream/60 text-ink-muted">
            <tr>
              <th className="px-4 py-3">Dish</th>
              <th className="px-4 py-3">Restaurant</th>
              <th className="px-4 py-3">Diet</th>
              <th className="px-4 py-3">Price</th>
              <th className="px-4 py-3">Stock</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {loading ? (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-ink-muted">
                  Loading menu items...
                </td>
              </tr>
            ) : paged.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-ink-muted">
                  No dishes match your filters.
                </td>
              </tr>
            ) : (
              paged.map((d) => (
                <tr key={d.dish_id}>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2.5">
                      {d.dish_image_url ? (
                        <img src={d.dish_image_url} alt={d.dish_name} className="h-9 w-9 rounded-xl border border-line object-cover" />
                      ) : (
                        <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-line bg-cream text-ink-muted">
                          <Utensils className="h-3.5 w-3.5" />
                        </div>
                      )}
                      <div>
                        <p className="font-semibold text-ink">{d.dish_name}</p>
                        <p className="font-mono text-[10px] text-ink-muted">{d.dish_id}</p>
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-3 text-ink-muted">{d.restaurant_name || d.restaurant_id}</td>
                  <td className="px-4 py-3 capitalize">{d.veg_type}</td>
                  <td className="px-4 py-3 font-semibold">{formatINR(d.price)}</td>
                  <td className="px-4 py-3">
                    {d.available_quantity === null ? "Untracked" : d.available_quantity}
                  </td>
                  <td className="px-4 py-3">
                    <button
                      onClick={() => toggleAvail(d)}
                      className={cn(
                        "rounded-full px-2.5 py-0.5 text-[10px] font-bold",
                        d.status === "available"
                          ? "bg-emerald-50 text-emerald-700"
                          : d.status === "low_stock"
                          ? "bg-amber-100 text-amber-800"
                          : "bg-red-50 text-red-700"
                      )}
                    >
                      {d.status.replaceAll("_", " ")}
                    </button>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        onClick={() => openEdit(d)}
                        aria-label={`Edit ${d.dish_name}`}
                        className="rounded-lg border border-line bg-white p-1.5 text-ink-muted hover:border-brand/40 hover:text-brand"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                      </button>
                      <button
                        onClick={() => setDeleteTarget(d)}
                        aria-label={`Deactivate ${d.dish_name}`}
                        className="rounded-lg border border-line bg-white p-1.5 text-ink-muted hover:border-red-200 hover:text-red-600"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {totalPages > 1 && (
        <div className="flex items-center justify-end gap-2 text-xs">
          <button disabled={page <= 1} onClick={() => setPage((p) => p - 1)} className="rounded-lg border border-line bg-white px-3 py-1 disabled:opacity-40">
            Prev
          </button>
          <span className="text-ink-muted">Page {page} / {totalPages} ({filtered.length} dishes)</span>
          <button disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)} className="rounded-lg border border-line bg-white px-3 py-1 disabled:opacity-40">
            Next
          </button>
        </div>
      )}

      {/* ADD / EDIT MODAL */}
      {modalOpen && (
        <div className="fixed inset-0 z-[1200] flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]">
          <form
            onSubmit={handleSave}
            className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-3xl border border-line bg-white p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-ink">
                {editingDish ? `Edit ${editingDish.dish_name}` : "Add New Dish"}
              </h3>
              <button type="button" onClick={() => setModalOpen(false)}><X className="h-4 w-4" /></button>
            </div>

            {formErr && (
              <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">{formErr}</div>
            )}

            {!editingDish && (
              <div>
                <label className="text-xs font-semibold text-ink">Restaurant</label>
                <select
                  value={formRestId}
                  onChange={(e) => setFormRestId(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-line bg-cream/40 px-3 py-2 text-xs outline-none focus:border-brand"
                >
                  {restaurants.map((r) => (
                    <option key={r.id} value={r.id}>{r.id} — {r.name}</option>
                  ))}
                </select>
              </div>
            )}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label className="text-xs font-semibold text-ink">Dish Name *</label>
                <input
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Paneer Tikka Masala"
                  className="mt-1 w-full rounded-xl border border-line bg-cream/40 px-3 py-2 text-xs outline-none focus:border-brand"
                />
              </div>
              <div>
                <label className="text-xs font-semibold text-ink">Price (₹) *</label>
                <input
                  type="number"
                  required
                  min={1}
                  step="0.01"
                  value={price}
                  onChange={(e) => setPrice(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-line bg-cream/40 px-3 py-2 text-xs outline-none focus:border-brand"
                />
              </div>
              <div>
                <label className="text-xs font-semibold text-ink">Dietary Type</label>
                <select
                  value={vegType}
                  onChange={(e) => setVegType(e.target.value as "veg" | "egg" | "nonveg")}
                  className="mt-1 w-full rounded-xl border border-line bg-cream/40 px-3 py-2 text-xs outline-none focus:border-brand"
                >
                  <option value="veg">Vegetarian</option>
                  <option value="egg">Eggetarian</option>
                  <option value="nonveg">Non-Vegetarian</option>
                </select>
              </div>
              <div>
                <label className="text-xs font-semibold text-ink">Spice Level (0–5)</label>
                <input
                  type="number"
                  min={0}
                  max={5}
                  value={spiceLevel}
                  onChange={(e) => setSpiceLevel(Number(e.target.value))}
                  className="mt-1 w-full rounded-xl border border-line bg-cream/40 px-3 py-2 text-xs outline-none focus:border-brand"
                />
              </div>
              <div>
                <label className="text-xs font-semibold text-ink">Stock Quantity (blank = untracked)</label>
                <input
                  type="number"
                  min={0}
                  value={stockQty}
                  onChange={(e) => setStockQty(e.target.value)}
                  placeholder="Optional"
                  className="mt-1 w-full rounded-xl border border-line bg-cream/40 px-3 py-2 text-xs outline-none focus:border-brand"
                />
              </div>
            </div>

            <div>
              <label className="text-xs font-semibold text-ink">Declared Allergens</label>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {ALLERGENS.map((a) => {
                  const active = allergens.includes(a.id);
                  return (
                    <button
                      key={a.id}
                      type="button"
                      onClick={() =>
                        setAllergens((prev) =>
                          prev.includes(a.id) ? prev.filter((x) => x !== a.id) : [...prev, a.id]
                        )
                      }
                      className={cn(
                        "rounded-full border px-2.5 py-1 text-[11px] font-medium",
                        active ? "border-red-300 bg-red-50 text-red-800" : "border-line bg-cream/50 text-ink-muted"
                      )}
                    >
                      {a.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-wrap gap-4 text-xs">
              {vegType === "veg" && (
                <label className="flex items-center gap-2 font-medium text-ink">
                  <input type="checkbox" checked={jainFriendly} onChange={(e) => setJainFriendly(e.target.checked)} />
                  Jain-friendly
                </label>
              )}
              <label className="flex items-center gap-2 font-medium text-ink">
                <input type="checkbox" checked={isAvailable} onChange={(e) => setIsAvailable(e.target.checked)} />
                Available for ordering
              </label>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setModalOpen(false)} className="rounded-full border border-line bg-cream px-4 py-2 text-xs font-semibold">
                Cancel
              </button>
              <button type="submit" disabled={saving} className="rounded-full bg-brand px-5 py-2 text-xs font-semibold text-white hover:bg-brand-dark disabled:opacity-50">
                {saving ? "Saving..." : editingDish ? "Save Changes" : "Add Dish"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* DELETE CONFIRMATION MODAL */}
      {deleteTarget && (
        <div className="fixed inset-0 z-[1200] flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]">
          <div className="w-full max-w-sm rounded-3xl border border-line bg-white p-6 shadow-2xl">
            <h3 className="text-base font-bold text-ink">Deactivate Dish?</h3>
            <p className="mt-1 text-xs text-ink-muted">
              Mark <strong>{deleteTarget.dish_name}</strong> as unavailable? Existing historical orders remain preserved.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button onClick={() => setDeleteTarget(null)} className="rounded-full border border-line bg-cream px-4 py-2 text-xs font-semibold">
                Cancel
              </button>
              <button onClick={confirmDelete} className="rounded-full bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-700">
                Deactivate
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
