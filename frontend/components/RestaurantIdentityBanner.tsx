"use client";

import { useState } from "react";
import { Store } from "lucide-react";
import type { Restaurant } from "@/types";
import { FavouriteButton } from "./FavouriteButton";
import { cn } from "@/lib/utils";

export function RestaurantIdentityBanner({
  restaurant,
  heightClass = "aspect-[16/10] max-h-[210px]",
}: {
  restaurant: Restaurant;
  heightClass?: string;
}) {
  const [imgFailed, setImgFailed] = useState(false);
  const [imgLoaded, setImgLoaded] = useState(false);
  // Strictly read ONLY `restaurant_image_url` (never dish or cuisine images)
  const showPhoto =
    Boolean(restaurant.restaurant_image_url) &&
    restaurant.image_match_type === "exact" &&
    !imgFailed;

  return (
    <div
      className={cn(
        "relative w-full overflow-hidden rounded-t-3xl border-b border-line bg-[#EFF2EC]",
        heightClass,
        !restaurant.is_open && "grayscale opacity-80"
      )}
    >
      {showPhoto ? (
        <>
          {!imgLoaded && (
            <div className="absolute inset-0 animate-pulse bg-[#E5EAE0]" aria-hidden="true" />
          )}
          <img
            src={restaurant.restaurant_image_url!}
            alt={`${restaurant.name} restaurant in ${restaurant.city}`}
            loading="lazy"
            decoding="async"
            onLoad={() => setImgLoaded(true)}
            onError={() => setImgFailed(true)}
            className={cn(
              "h-full w-full object-cover transition-all duration-500 group-hover:scale-105",
              imgLoaded ? "opacity-100" : "opacity-0"
            )}
          />
        </>
      ) : (
        <div className="flex h-full w-full flex-col items-center justify-center gap-2 px-4 text-center text-ink-muted">
          <span className="flex h-11 w-11 items-center justify-center rounded-2xl border border-line bg-white text-brand shadow-sm">
            <Store className="h-5 w-5" />
          </span>
          <span className="text-xs font-medium text-ink">No verified photo available</span>
          <span className="text-[11px] text-ink-muted">{restaurant.city} · {restaurant.cuisine}</span>
        </div>
      )}

      {/* Persistent Favourite Heart (top-right corner) */}
      <FavouriteButton
        kind="restaurant"
        targetId={restaurant.id}
        label={restaurant.name}
        className="absolute right-3 top-3 z-10"
      />

      {/* Open / Closed overlay badge (bottom-left so heart has top-right cleanly) */}
      <span
        className={cn(
          "absolute bottom-3 left-3 rounded-full px-2.5 py-1 text-[11px] font-semibold shadow-sm backdrop-blur-sm",
          restaurant.is_open ? "bg-emerald-600/95 text-white" : "bg-ink/85 text-white"
        )}
      >
        {restaurant.is_open ? "Open" : "Closed"}
      </span>
    </div>
  );
}
