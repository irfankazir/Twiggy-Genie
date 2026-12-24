"use client";

import { useState } from "react";
import { Clock, Plus, Star, Utensils } from "lucide-react";
import type { Dish } from "@/types";
import { cn, formatINR } from "@/lib/utils";
import { DietDot, SafetyBadge, SpiceIndicator } from "./Badges";
import { FavouriteButton } from "./FavouriteButton";

export function DishCard({
  dish,
  onAdd,
  compact = false,
}: {
  dish: Dish;
  cuisine?: string | null;
  onAdd: (dishId: string) => Promise<boolean>;
  compact?: boolean;
}) {
  const [adding, setAdding] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);

  // Strictly read ONLY `dish_image_url` (never restaurant images)
  const hasVerifiedImage =
    Boolean(dish.dish_image_url) && dish.image_match_type === "exact" && !imgFailed;

  const handleAdd = async () => {
    setAdding(true);
    try {
      await onAdd(dish.id);
    } finally {
      setAdding(false);
    }
  };

  const dietTone =
    dish.veg_type === "veg"
      ? "bg-[#F8F1D8] text-[#0B0B0B]"
      : dish.veg_type === "egg"
      ? "bg-[#FBF4E6] text-[#8A5A12]"
      : "bg-[#F8EEEC] text-[#7A2A20]";

  return (
    <div className="group flex flex-col overflow-hidden rounded-2xl border border-line bg-white shadow-soft transition-all hover:border-brand/30 hover:shadow-card">
      <div
        className={cn(
          "relative w-full overflow-hidden border-b border-line/70",
          compact ? "h-24" : "h-32",
          !hasVerifiedImage && dietTone
        )}
      >
        {hasVerifiedImage ? (
          <img
            src={dish.dish_image_url!}
            alt={dish.name}
            loading="lazy"
            decoding="async"
            onError={() => setImgFailed(true)}
            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
          />
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center px-3 text-center">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/80 shadow-sm ring-1 ring-black/5">
              <Utensils className="h-4 w-4 opacity-80" />
            </span>
            <span className="mt-1.5 text-[10px] font-medium opacity-70">
              {dish.veg_type === "veg"
                ? dish.jain_friendly
                  ? "Jain · Veg"
                  : "Vegetarian"
                : dish.veg_type === "egg"
                ? "Contains Egg"
                : "Non-Vegetarian"}
            </span>
          </div>
        )}

        <div className="absolute left-2.5 top-2.5 flex items-center gap-1 rounded-full bg-white/95 px-2 py-0.5 text-[11px] font-semibold text-ink shadow-sm backdrop-blur-sm">
          <Star className="h-3 w-3 fill-amber-400 text-amber-400" />
          {dish.rating.toFixed(1)}
        </div>
        <FavouriteButton
          kind="dish"
          targetId={dish.id}
          label={dish.name}
          className="absolute right-2.5 top-2.5 z-10 h-7 w-7"
        />
        {dish.eta_minutes !== undefined && (
          <div className="absolute bottom-2 right-2.5 flex items-center gap-1 rounded-full bg-brand/90 px-2 py-0.5 text-[11px] font-medium text-white backdrop-blur-sm">
            <Clock className="h-3 w-3 text-brand-accent" />
            {dish.eta_minutes}m
          </div>
        )}
      </div>

      <div className="flex flex-1 flex-col p-3.5">
        <div className="flex items-start justify-between gap-2">
          <DietDot vegType={dish.veg_type} jainFriendly={dish.jain_friendly} />
          <SpiceIndicator level={dish.spice_level} />
        </div>

        <h4 className="mt-2 line-clamp-1 text-sm font-semibold text-ink">{dish.name}</h4>
        {dish.restaurant_name && (
          <p className="mt-0.5 line-clamp-1 text-xs text-ink-muted">{dish.restaurant_name}</p>
        )}

        <div className="mt-2 flex flex-wrap gap-1.5">
          <SafetyBadge
            safe={dish.allergen_safe !== false && dish.diet_compatible !== false}
            label={
              dish.allergen_safe === false
                ? "Allergen alert"
                : dish.diet_compatible === false
                ? "Diet mismatch"
                : dish.jain_friendly
                ? "Jain & safe"
                : "Verified safe"
            }
          />
          {dish.allergens && dish.allergens.length > 0 && (
            <span className="rounded-full border border-line bg-cream px-2 py-0.5 text-[10px] text-ink-muted">
              Has: {dish.allergens.join(", ")}
            </span>
          )}
        </div>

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
