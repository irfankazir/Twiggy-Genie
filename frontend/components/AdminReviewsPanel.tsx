"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { BadgeCheck, Eye, EyeOff, Search, Star, X } from "lucide-react";
import { API_BASE, getStoredToken } from "@/lib/api";
import { cn } from "@/lib/utils";

export function AdminReviewsPanel({ onToast }: { onToast: (msg: string) => void }) {
  const [reviews, setReviews] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [starFilter, setStarFilter] = useState("");
  const [visFilter, setVisFilter] = useState<"all" | "visible" | "hidden">("all");

  const [target, setTarget] = useState<any | null>(null);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    const token = getStoredToken();
    try {
      const qs = starFilter ? `?rating=${encodeURIComponent(starFilter)}` : "";
      const res = await fetch(`${API_BASE}/api/admin/reviews${qs}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (res.ok) {
        const d = await res.json();
        setReviews(d.reviews || []);
      }
    } finally {
      setLoading(false);
    }
  }, [starFilter]);

  useEffect(() => {
    load();
  }, [load]);

  const stats = useMemo(
    () => ({
      total: reviews.length,
      visible: reviews.filter((r) => !r.is_hidden).length,
      hidden: reviews.filter((r) => r.is_hidden).length,
      verified: reviews.filter((r) => r.is_verified_order).length,
    }),
    [reviews]
  );

  const filtered = useMemo(() => {
    let rows = [...reviews];
    if (visFilter === "visible") rows = rows.filter((r) => !r.is_hidden);
    if (visFilter === "hidden") rows = rows.filter((r) => r.is_hidden);
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      rows = rows.filter(
        (r) =>
          (r.restaurant_id || "").toLowerCase().includes(q) ||
          (r.review_text || "").toLowerCase().includes(q) ||
          (r.review_id || "").toLowerCase().includes(q)
      );
    }
    return rows;
  }, [reviews, visFilter, search]);

  const submitModeration = async () => {
    if (!target) return;
    setSaving(true);
    const token = getStoredToken();
    try {
      const nextHidden = !target.is_hidden;
      const res = await fetch(`${API_BASE}/api/admin/reviews/${encodeURIComponent(target.review_id)}/moderate`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          is_hidden: nextHidden,
          moderation_note: note.trim() || (nextHidden ? "Hidden by moderator" : "Restored by moderator"),
        }),
      });
      if (res.ok) {
        onToast(nextHidden ? "Review hidden & logged to audit trail." : "Review restored & logged to audit trail.");
        setTarget(null);
        setNote("");
        await load();
      } else {
        onToast("Could not moderate review.");
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Live Stats */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          { label: "Total Reviews", value: stats.total },
          { label: "Visible", value: stats.visible },
          { label: "Hidden / Moderated", value: stats.hidden },
          { label: "Verified Orders", value: stats.verified },
        ].map((k) => (
          <div key={k.label} className="rounded-2xl border border-line bg-white p-4 shadow-soft">
            <p className="text-[11px] font-medium text-ink-muted">{k.label}</p>
            <p className="mt-1 text-xl font-bold text-ink">{loading ? "—" : k.value}</p>
          </div>
        ))}
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2.5">
        <div className="relative min-w-[200px] flex-1 max-w-sm">
          <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-ink-muted" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search restaurant ID, review ID, or text..."
            className="w-full rounded-xl border border-line bg-white py-2 pl-9 pr-3 text-xs outline-none focus:border-brand"
          />
        </div>
        <select
          value={starFilter}
          onChange={(e) => setStarFilter(e.target.value)}
          className="rounded-xl border border-line bg-white px-3 py-2 text-xs outline-none"
        >
          <option value="">All Star Ratings</option>
          {[5, 4, 3, 2, 1].map((n) => (
            <option key={n} value={String(n)}>{n} Stars</option>
          ))}
        </select>
        <select
          value={visFilter}
          onChange={(e) => setVisFilter(e.target.value as "all" | "visible" | "hidden")}
          className="rounded-xl border border-line bg-white px-3 py-2 text-xs outline-none"
        >
          <option value="all">All Visibility</option>
          <option value="visible">Visible Only</option>
          <option value="hidden">Hidden Only</option>
        </select>
      </div>

      {/* List */}
      {loading ? (
        <div className="h-32 animate-pulse rounded-3xl bg-white" />
      ) : filtered.length === 0 ? (
        <div className="rounded-3xl border border-line bg-white p-10 text-center">
          <p className="text-sm font-semibold text-ink">No customer reviews yet</p>
          <p className="mt-1 text-xs text-ink-muted">
            No fabricated or sample reviews are shown. Reviews appear here after customers complete verified delivered orders.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {filtered.map((r) => (
            <article
              key={r.review_id}
              className={cn(
                "flex flex-wrap items-start justify-between gap-4 rounded-2xl border bg-white p-4 text-xs shadow-soft",
                r.is_hidden ? "border-red-200 bg-red-50/30" : "border-line"
              )}
            >
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono font-bold text-brand">{r.restaurant_id}</span>
                  <span className="inline-flex items-center gap-0.5 font-bold text-ink">
                    <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" />
                    {r.rating}.0
                  </span>
                  {r.is_verified_order && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-800">
                      <BadgeCheck className="h-3 w-3" /> Verified Order
                    </span>
                  )}
                  {r.is_hidden && (
                    <span className="rounded-full bg-red-100 px-2 py-0.5 text-[10px] font-bold text-red-700">
                      Hidden
                    </span>
                  )}
                  <span className="text-[11px] text-ink-muted">
                    {new Date(r.created_at).toLocaleDateString("en-IN")}
                  </span>
                </div>
                <p className="mt-1.5 text-sm text-ink">{r.review_text}</p>
                {r.moderation_note && (
                  <p className="mt-1 text-[11px] text-amber-800">Moderation note: {r.moderation_note}</p>
                )}
              </div>

              <button
                onClick={() => { setTarget(r); setNote(r.moderation_note || ""); }}
                className={cn(
                  "inline-flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold",
                  r.is_hidden ? "bg-emerald-50 text-emerald-700 hover:bg-emerald-100" : "bg-red-50 text-red-700 hover:bg-red-100"
                )}
              >
                {r.is_hidden ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                {r.is_hidden ? "Restore" : "Hide"}
              </button>
            </article>
          ))}
        </div>
      )}

      {/* Moderation Confirmation Modal */}
      {target && (
        <div className="fixed inset-0 z-[1200] flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]">
          <div className="w-full max-w-md rounded-3xl border border-line bg-white p-6 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-ink">
                {target.is_hidden ? "Restore Review" : "Hide Review"}
              </h3>
              <button onClick={() => setTarget(null)}><X className="h-4 w-4" /></button>
            </div>
            <p className="mt-1 text-xs text-ink-muted">
              Review text and rating are never modified. Moderation actions are recorded in the admin audit log.
            </p>
            <input
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Documented moderation reason..."
              className="mt-4 w-full rounded-xl border border-line px-3 py-2 text-xs outline-none focus:border-brand"
            />
            <div className="mt-5 flex justify-end gap-2">
              <button onClick={() => setTarget(null)} className="rounded-full border border-line bg-cream px-4 py-2 text-xs font-semibold">
                Cancel
              </button>
              <button
                disabled={saving}
                onClick={submitModeration}
                className="rounded-full bg-brand px-4 py-2 text-xs font-semibold text-white hover:bg-brand-dark disabled:opacity-50"
              >
                {saving ? "Saving..." : target.is_hidden ? "Confirm Restore" : "Confirm Hide"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
