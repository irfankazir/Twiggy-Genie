"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  BadgeCheck,
  Edit3,
  MessageSquarePlus,
  Star,
  ThumbsUp,
  Trash2,
} from "lucide-react";
import { useApp } from "@/components/AppProvider";
import { reviewsApi } from "@/lib/api";
import type { RatingSummary, RestaurantReview, ReviewEligibility } from "@/types";
import { cn } from "@/lib/utils";

function StarPicker({
  value,
  onChange,
  size = "md",
  label,
}: {
  value: number;
  onChange: (n: number) => void;
  size?: "sm" | "md";
  label?: string;
}) {
  return (
    <div className="flex items-center gap-1" role="radiogroup" aria-label={label || "Star rating"}>
      {[1, 2, 3, 4, 5].map((n) => (
        <button
          key={n}
          type="button"
          onClick={() => onChange(n)}
          aria-label={`${n} star${n > 1 ? "s" : ""}`}
          className="transition hover:scale-110"
        >
          <Star
            className={cn(
              size === "sm" ? "h-4 w-4" : "h-6 w-6",
              n <= value ? "fill-amber-400 text-amber-400" : "text-line"
            )}
          />
        </button>
      ))}
    </div>
  );
}

export function ReviewsSection({
  restaurantId,
  restaurantName,
}: {
  restaurantId: string;
  restaurantName: string;
}) {
  const { user, showToast } = useApp();
  const [summary, setSummary] = useState<RatingSummary | null>(null);
  const [reviews, setReviews] = useState<RestaurantReview[]>([]);
  const [total, setTotal] = useState(0);
  const [sort, setSort] = useState<"latest" | "highest" | "lowest" | "helpful">("latest");
  const [starFilter, setStarFilter] = useState<number | null>(null);
  const [verifiedOnly, setVerifiedOnly] = useState(false);
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(true);
  const [eligibility, setEligibility] = useState<ReviewEligibility | null>(null);

  // Create / edit form state
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [rating, setRating] = useState(5);
  const [foodRating, setFoodRating] = useState<number>(0);
  const [deliveryRating, setDeliveryRating] = useState<number>(0);
  const [serviceRating, setServiceRating] = useState<number>(0);
  const [reviewText, setReviewText] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const loadSummary = useCallback(async () => {
    try {
      const s = await reviewsApi.summary(restaurantId);
      setSummary(s);
    } catch {
      // ignore
    }
  }, [restaurantId]);

  const loadReviews = useCallback(
    async (reset = false) => {
      const nextOffset = reset ? 0 : offset;
      setLoading(true);
      try {
        const res = await reviewsApi.list(restaurantId, {
          sort,
          star: starFilter,
          verifiedOnly,
          limit: 10,
          offset: nextOffset,
        });
        if (reset) {
          setReviews(res.reviews);
          setOffset(res.reviews.length);
        } else {
          setReviews((prev) => {
            const seen = new Set(prev.map((x) => x.review_id));
            return [...prev, ...res.reviews.filter((x) => !seen.has(x.review_id))];
          });
          setOffset(nextOffset + res.reviews.length);
        }
        setTotal(res.total);
      } catch {
        // ignore
      } finally {
        setLoading(false);
      }
    },
    [restaurantId, sort, starFilter, verifiedOnly, offset]
  );

  useEffect(() => {
    loadSummary();
  }, [loadSummary]);

  useEffect(() => {
    loadReviews(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [restaurantId, sort, starFilter, verifiedOnly]);

  useEffect(() => {
    if (!user) {
      setEligibility(null);
      return;
    }
    reviewsApi.eligibility(restaurantId).then(setEligibility).catch(() => setEligibility(null));
  }, [user, restaurantId]);

  const resetForm = () => {
    setFormOpen(false);
    setEditingId(null);
    setRating(5);
    setFoodRating(0);
    setDeliveryRating(0);
    setServiceRating(0);
    setReviewText("");
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (reviewText.trim().length < 5) {
      showToast("Please write at least 5 characters for your review.", "error");
      return;
    }
    setSubmitting(true);
    try {
      const payload = {
        rating,
        review_text: reviewText.trim(),
        food_quality_rating: foodRating || null,
        delivery_rating: deliveryRating || null,
        service_rating: serviceRating || null,
      };
      if (editingId) {
        await reviewsApi.update(editingId, payload);
        showToast("Review updated!", "success");
      } else {
        await reviewsApi.create(restaurantId, {
          ...payload,
          order_id: eligibility?.eligible_orders[0]?.order_id,
        });
        showToast("Thank you! Your verified review has been posted.", "success");
      }
      resetForm();
      await Promise.all([
        loadSummary(),
        loadReviews(true),
        user ? reviewsApi.eligibility(restaurantId).then(setEligibility).catch(() => {}) : Promise.resolve(),
      ]);
    } catch (err: unknown) {
      const msg = (err as { message?: string })?.message || "Could not submit review.";
      showToast(msg, "error");
    } finally {
      setSubmitting(false);
    }
  };

  const handleEdit = (r: RestaurantReview) => {
    setEditingId(r.review_id);
    setRating(r.rating);
    setFoodRating(r.food_quality_rating || 0);
    setDeliveryRating(r.delivery_rating || 0);
    setServiceRating(r.service_rating || 0);
    setReviewText(r.review_text);
    setFormOpen(true);
  };

  const handleDelete = async (reviewId: string) => {
    try {
      await reviewsApi.delete(reviewId);
      showToast("Review deleted.", "success");
      await Promise.all([
        loadSummary(),
        loadReviews(true),
        user ? reviewsApi.eligibility(restaurantId).then(setEligibility).catch(() => {}) : Promise.resolve(),
      ]);
    } catch (err: unknown) {
      showToast((err as { message?: string })?.message || "Could not delete review.", "error");
    }
  };

  const handleHelpfulToggle = async (r: RestaurantReview) => {
    if (!user) {
      showToast("Sign in to mark reviews as helpful.", "info");
      return;
    }
    if (r.is_mine) return;
    try {
      const res = r.voted_helpful_by_me
        ? await reviewsApi.removeHelpful(r.review_id)
        : await reviewsApi.voteHelpful(r.review_id);
      setReviews((prev) =>
        prev.map((x) =>
          x.review_id === r.review_id
            ? { ...x, helpful_count: res.helpful_count, voted_helpful_by_me: res.voted_helpful_by_me }
            : x
        )
      );
    } catch (err: unknown) {
      showToast((err as { message?: string })?.message || "Could not update vote.", "error");
    }
  };

  const displayRating = summary?.has_customer_reviews
    ? summary.average_rating?.toFixed(1)
    : summary?.dataset_rating.toFixed(1);

  return (
    <section
      id="reviews"
      className="mt-10 rounded-3xl border border-line bg-white p-5 shadow-card sm:p-7"
    >
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-ink">Reviews & Ratings</h2>
          <p className="mt-0.5 text-xs text-ink-muted">
            Verified customer feedback from completed orders at {restaurantName}.
          </p>
        </div>

        {user ? (
          eligibility?.eligible && !formOpen ? (
            <button
              type="button"
              onClick={() => setFormOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-full bg-brand px-4 py-2 text-xs font-semibold text-white transition hover:bg-brand-dark"
            >
              <MessageSquarePlus className="h-3.5 w-3.5 text-brand-accent" />
              Write a review
            </button>
          ) : !formOpen ? (
            <span className="rounded-full border border-line bg-cream px-3.5 py-1.5 text-[11px] font-medium text-ink-muted">
              Complete a delivered order to review
            </span>
          ) : null
        ) : (
          <Link
            href="/auth"
            className="rounded-full border border-line bg-cream px-4 py-2 text-xs font-semibold text-brand hover:border-brand/40"
          >
            Sign in to review
          </Link>
        )}
      </div>

      {/* Rating Summary + Distribution */}
      {summary && (
        <div className="mt-6 grid grid-cols-1 gap-6 rounded-2xl border border-line bg-cream/40 p-5 md:grid-cols-3">
          <div className="flex flex-col justify-center">
            <div className="flex items-baseline gap-2">
              <span className="text-4xl font-bold tracking-tight text-ink">{displayRating}</span>
              <span className="text-sm text-ink-muted">/ 5</span>
            </div>
            <div className="mt-1.5 flex items-center gap-1">
              {[1, 2, 3, 4, 5].map((n) => (
                <Star
                  key={n}
                  className={cn(
                    "h-4 w-4",
                    n <= Math.round(Number(displayRating || 0))
                      ? "fill-amber-400 text-amber-400"
                      : "text-line"
                  )}
                />
              ))}
            </div>
            <p className="mt-2 text-xs font-medium text-ink">
              {summary.total_reviews} customer review{summary.total_reviews === 1 ? "" : "s"}
              {summary.verified_reviews > 0 && ` · ${summary.verified_reviews} verified`}
            </p>
            {!summary.has_customer_reviews && (
              <p className="mt-1 text-[11px] text-ink-muted">
                Showing initial catalog rating — no verified customer reviews submitted yet.
              </p>
            )}
            {summary.low_sample_warning && (
              <p className="mt-1 text-[11px] text-amber-700">
                Based on a small sample of reviews.
              </p>
            )}
          </div>

          <div className="space-y-2 md:col-span-2">
            {summary.distribution.map((row) => (
              <button
                key={row.star}
                type="button"
                onClick={() => setStarFilter((prev) => (prev === row.star ? null : row.star))}
                className={cn(
                  "flex w-full items-center gap-3 rounded-lg px-1.5 py-0.5 text-xs transition hover:bg-white",
                  starFilter === row.star && "bg-white ring-1 ring-brand/30"
                )}
              >
                <span className="w-8 text-left font-semibold text-ink">{row.star} ★</span>
                <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-line/70">
                  <div
                    className="h-full rounded-full bg-amber-400 transition-all"
                    style={{ width: `${row.percentage}%` }}
                  />
                </div>
                <span className="w-10 text-right text-ink-muted">{row.count}</span>
              </button>
            ))}

            {(summary.food_quality_avg || summary.delivery_avg || summary.service_avg) && (
              <div className="mt-3 flex flex-wrap gap-3 border-t border-line pt-3 text-[11px] text-ink-muted">
                {summary.food_quality_avg && (
                  <span>
                    Food quality: <strong className="text-ink">{summary.food_quality_avg.toFixed(1)}</strong>
                  </span>
                )}
                {summary.delivery_avg && (
                  <span>
                    Delivery: <strong className="text-ink">{summary.delivery_avg.toFixed(1)}</strong>
                  </span>
                )}
                {summary.service_avg && (
                  <span>
                    Service: <strong className="text-ink">{summary.service_avg.toFixed(1)}</strong>
                  </span>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Submit / Edit Form */}
      {formOpen && (
        <form
          onSubmit={handleSubmit}
          className="mt-6 space-y-4 rounded-2xl border border-brand/25 bg-brand-accent-soft/20 p-5"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-ink">
              {editingId ? "Edit your review" : "Share your verified order experience"}
            </h3>
            <button type="button" onClick={resetForm} className="text-xs text-ink-muted hover:text-ink">
              Cancel
            </button>
          </div>

          <div>
            <label className="text-xs font-semibold text-ink">Overall rating *</label>
            <div className="mt-1.5">
              <StarPicker value={rating} onChange={setRating} label="Overall rating" />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="text-[11px] font-medium text-ink-muted">Food quality (optional)</label>
              <div className="mt-1">
                <StarPicker value={foodRating} onChange={setFoodRating} size="sm" label="Food quality rating" />
              </div>
            </div>
            <div>
              <label className="text-[11px] font-medium text-ink-muted">Delivery (optional)</label>
              <div className="mt-1">
                <StarPicker value={deliveryRating} onChange={setDeliveryRating} size="sm" label="Delivery rating" />
              </div>
            </div>
            <div>
              <label className="text-[11px] font-medium text-ink-muted">Service (optional)</label>
              <div className="mt-1">
                <StarPicker value={serviceRating} onChange={setServiceRating} size="sm" label="Service rating" />
              </div>
            </div>
          </div>

          <div>
            <label className="text-xs font-semibold text-ink">Written review *</label>
            <textarea
              rows={3}
              minLength={5}
              maxLength={1500}
              required
              value={reviewText}
              onChange={(e) => setReviewText(e.target.value)}
              placeholder="How was the taste, packaging, freshness, and delivery speed?"
              className="mt-1.5 w-full rounded-xl border border-line bg-white p-3 text-sm outline-none focus:border-brand"
            />
          </div>

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={resetForm}
              className="rounded-full border border-line bg-white px-4 py-2 text-xs font-semibold text-ink"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-full bg-brand px-5 py-2 text-xs font-semibold text-white transition hover:bg-brand-dark disabled:opacity-60"
            >
              {submitting ? "Saving..." : editingId ? "Save Changes" : "Post Verified Review"}
            </button>
          </div>
        </form>
      )}

      {/* Sort & Filter Controls */}
      <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: "latest", label: "Latest" },
              { id: "helpful", label: "Most helpful" },
              { id: "highest", label: "Highest rated" },
              { id: "lowest", label: "Lowest rated" },
            ] as const
          ).map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => setSort(s.id)}
              className={cn(
                "rounded-full px-3.5 py-1.5 text-xs font-semibold transition",
                sort === s.id
                  ? "bg-brand text-white"
                  : "border border-line bg-cream/60 text-ink-muted hover:text-ink"
              )}
            >
              {s.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setVerifiedOnly((v) => !v)}
            className={cn(
              "inline-flex items-center gap-1 rounded-full border px-3 py-1.5 text-xs font-semibold transition",
              verifiedOnly
                ? "border-emerald-600 bg-emerald-600 text-white"
                : "border-line bg-white text-ink-muted hover:border-brand/40"
            )}
          >
            <BadgeCheck className="h-3.5 w-3.5" />
            Verified only
          </button>
          {starFilter && (
            <button
              type="button"
              onClick={() => setStarFilter(null)}
              className="rounded-full border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800"
            >
              {starFilter} ★ ×
            </button>
          )}
        </div>
      </div>

      {/* Review List */}
      <div className="mt-5 space-y-3">
        {loading && reviews.length === 0 ? (
          <div className="space-y-3">
            {[1, 2].map((i) => (
              <div key={i} className="h-24 animate-pulse rounded-2xl bg-cream" />
            ))}
          </div>
        ) : reviews.length === 0 ? (
          <div className="rounded-2xl border border-line bg-cream/30 p-10 text-center">
            <p className="text-sm font-semibold text-ink">No customer reviews yet</p>
            <p className="mt-1 text-xs text-ink-muted">
              {starFilter || verifiedOnly
                ? "Try clearing your active review filters."
                : "Reviews appear here after customers complete a delivered order."}
            </p>
          </div>
        ) : (
          reviews.map((r) => (
            <article key={r.review_id} className="rounded-2xl border border-line bg-cream/25 p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-bold text-ink">{r.author_name}</span>
                    {r.is_verified_order && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-800">
                        <BadgeCheck className="h-3 w-3" />
                        Verified Order
                      </span>
                    )}
                  </div>
                  <div className="mt-1 flex items-center gap-2 text-[11px] text-ink-muted">
                    <span className="inline-flex items-center gap-0.5 font-semibold text-ink">
                      {Array.from({ length: r.rating }).map((_, idx) => (
                        <Star key={idx} className="h-3 w-3 fill-amber-400 text-amber-400" />
                      ))}
                      <span className="ml-1">{r.rating}.0</span>
                    </span>
                    <span>·</span>
                    <time dateTime={r.created_at}>
                      {new Date(r.created_at).toLocaleDateString("en-IN", {
                        day: "numeric",
                        month: "short",
                        year: "numeric",
                      })}
                    </time>
                  </div>
                </div>

                {r.is_mine && (
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => handleEdit(r)}
                      aria-label="Edit review"
                      className="flex h-8 w-8 items-center justify-center rounded-full border border-line bg-white text-ink-muted hover:text-brand"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(r.review_id)}
                      aria-label="Delete review"
                      className="flex h-8 w-8 items-center justify-center rounded-full border border-line bg-white text-ink-muted hover:border-red-200 hover:text-red-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}
              </div>

              <p className="mt-2.5 text-sm leading-relaxed text-ink">{r.review_text}</p>

              {(r.food_quality_rating || r.delivery_rating || r.service_rating) && (
                <div className="mt-2 flex flex-wrap gap-3 text-[11px] text-ink-muted">
                  {r.food_quality_rating && <span>Food: {r.food_quality_rating}/5</span>}
                  {r.delivery_rating && <span>Delivery: {r.delivery_rating}/5</span>}
                  {r.service_rating && <span>Service: {r.service_rating}/5</span>}
                </div>
              )}

              <div className="mt-3 flex items-center justify-between">
                <button
                  type="button"
                  disabled={r.is_mine}
                  onClick={() => handleHelpfulToggle(r)}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-semibold transition disabled:opacity-50",
                    r.voted_helpful_by_me
                      ? "border-brand bg-brand-accent-soft text-brand"
                      : "border-line bg-white text-ink-muted hover:border-brand/40 hover:text-ink"
                  )}
                >
                  <ThumbsUp className="h-3 w-3" />
                  Helpful ({r.helpful_count})
                </button>
              </div>
            </article>
          ))
        )}
      </div>

      {reviews.length < total && (
        <div className="mt-5 text-center">
          <button
            type="button"
            disabled={loading}
            onClick={() => loadReviews(false)}
            className="rounded-full border border-line bg-cream px-5 py-2 text-xs font-semibold text-ink hover:border-brand/40 disabled:opacity-50"
          >
            {loading ? "Loading..." : `Load more reviews (${total - reviews.length} remaining)`}
          </button>
        </div>
      )}
    </section>
  );
}
