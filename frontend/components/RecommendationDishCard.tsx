"use client";

import { useState } from "react";
import Link from "next/link";
import {
  Clock,
  Heart,
  Plus,
  Sparkles,
  Star,
  ThumbsDown,
  ThumbsUp,
  Utensils,
} from "lucide-react";
import type { Dish } from "@/types";
import { cn, formatINR } from "@/lib/utils";
import { DietDot, SafetyBadge, SpiceIndicator } from "./Badges";
import { FavouriteButton } from "./FavouriteButton";

export interface RecommendedDish extends Dish {
  cuisine?: string;
  reasons?: string[];
  score?: number;
  user_feedback?: string | null;
  allergen_verified?: boolean;
  order_count?: number | null;
}

export function RecommendationDishCard({
  dish,
  onAdd,
  onFeedback,
  onSimilar,
}: {
  dish: RecommendedDish;
  onAdd: (dishId: string) => Promise<boolean>;
  onFeedback?: (dishId: string, fb: "like" | "dislike" | "favorite" | "clear") => void;
  onSimilar?: (dish: RecommendedDish) => void;
}) {
  const [adding, setAdding] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);

  const hasVerifiedImg =
    Boolean(dish.dish_image_url) && dish.image_match_type === "exact" && !imgFailed;

  const handleAdd = async () => {
    setAdding(true);
    try {
      await onAdd(dish.id);
    } finally {
      setAdding(false);
    }
  };

  const toggleFb = (fb: "like" | "dislike" | "favorite") => {
    if (!onFeedback) return;
    onFeedback(dish.id, dish.user_feedback === fb ? "clear" : fb);
  };

  return (
    <div className="group flex flex-col overflow-hidden rounded-2xl border border-line bg-white shadow-soft transition duration-300 hover:-translate-y-0.5 hover:border-brand/30 hover:shadow-card">
      <div className="relative h-36 w-full overflow-hidden border-b border-line bg-[#EFF2EC]">
        {hasVerifiedImg ? (
          <img
            src={dish.dish_image_url!}
            alt={dish.name}
            loading="lazy"
            decoding="async"
            onError={() => setImgFailed(true)}
            className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center text-ink-muted">
            <Utensils className="h-5 w-5 opacity-60" />
          </div>
        )}
        <span className="absolute left-2.5 top-2.5 inline-flex items-center gap-1 rounded-full bg-white/95 px-2 py-0.5 text-[11px] font-bold text-ink shadow-sm">
          <Star className="h-3 w-3 fill-amber-400 text-amber-400" />
          {dish.rating.toFixed(1)}
        </span>
        <FavouriteButton
          kind="dish"
          targetId={dish.id}
          label={dish.name}
          className="absolute right-2.5 top-2.5 z-10 h-7 w-7"
        />
        {dish.eta_minutes !== undefined && (
          <span className="absolute bottom-2 right-2.5 inline-flex items-center gap-1 rounded-full bg-brand/90 px-2 py-0.5 text-[11px] font-medium text-white backdrop-blur-sm">
            <Clock className="h-3 w-3 text-brand-accent" />
            {dish.eta_minutes}m
          </span>
        )}
      </div>

      <div className="flex flex-1 flex-col p-3.5">
        <div className="flex items-start justify-between gap-2">
          <DietDot vegType={dish.veg_type} jainFriendly={dish.jain_friendly} />
          <SpiceIndicator level={dish.spice_level} />
        </div>

        <h4 className="mt-2 line-clamp-1 text-sm font-bold text-ink">{dish.name}</h4>
        {dish.restaurant_name && (
          <Link
            href={`/restaurants/${dish.restaurant_id}`}
            className="mt-0.5 line-clamp-1 text-xs text-ink-muted hover:text-brand hover:underline"
          >
            {dish.restaurant_name}
          </Link>
        )}

        {/* Short honest explanation pill */}
        {dish.reasons && dish.reasons.length > 0 && (
          <p className="mt-2 flex items-start gap-1 rounded-xl bg-brand-accent-soft/55 px-2.5 py-1.5 text-[11px] font-medium text-brand">
            <Sparkles className="mt-0.5 h-3 w-3 shrink-0" />
            <span className="line-clamp-2">{dish.reasons[0]}</span>
          </p>
        )}

        <div className="mt-2 flex flex-wrap gap-1">
          <SafetyBadge
            safe={dish.allergen_safe !== false && dish.allergen_verified !== false}
            label={
              dish.allergen_verified === false
                ? "Unverified allergens"
                : dish.jain_friendly
                ? "Jain safe"
                : "Verified safe"
            }
          />
        </div>

        {/* Feedback row */}
        {onFeedback && (
          <div className="mt-2.5 flex items-center justify-between gap-1 border-t border-line pt-2">
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => toggleFb("like")}
                title="Like"
                className={cn(
                  "flex h-7 w-7 items-center justify-center rounded-full border transition",
                  dish.user_feedback === "like"
                    ? "border-brand bg-brand text-brand-accent"
                    : "border-line bg-cream/60 text-ink-muted hover:border-brand/40"
                )}
              >
                <ThumbsUp className="h-3 w-3" />
              </button>
              <button
                type="button"
                onClick={() => toggleFb("dislike")}
                title="Dislike"
                className={cn(
                  "flex h-7 w-7 items-center justify-center rounded-full border transition",
                  dish.user_feedback === "dislike"
                    ? "border-red-300 bg-red-50 text-red-700"
                    : "border-line bg-cream/60 text-ink-muted hover:border-red-200"
                )}
              >
                <ThumbsDown className="h-3 w-3" />
              </button>
              <button
                type="button"
                onClick={() => toggleFb("favorite")}
                title="Favourite"
                className={cn(
                  "flex h-7 w-7 items-center justify-center rounded-full border transition",
                  dish.user_feedback === "favorite"
                    ? "border-rose-300 bg-rose-50 text-rose-600"
                    : "border-line bg-cream/60 text-ink-muted hover:border-rose-200"
                )}
              >
                <Heart
                  className={cn("h-3 w-3", dish.user_feedback === "favorite" && "fill-rose-500")}
                />
              </button>
            </div>
            {onSimilar && (
              <button
                type="button"
                onClick={() => onSimilar(dish)}
                className="text-[11px] font-semibold text-brand hover:underline"
              >
                Similar →
              </button>
            )}
          </div>
        )}

        <div className="mt-auto flex items-center justify-between pt-3">
          <span className="text-base font-bold text-ink">{formatINR(dish.price)}</span>
          <button
            onClick={handleAdd}
            disabled={adding}
            className="inline-flex items-center gap-1 rounded-full bg-brand px-3.5 py-1.5 text-xs font-semibold text-white transition hover:bg-brand-dark disabled:opacity-60"
          >
            <Plus className="h-3.5 w-3.5 text-brand-accent" />
            {adding ? "Adding..." : "Add"}
          </button>
        </div>
      </div>
    </div>
  );
}
