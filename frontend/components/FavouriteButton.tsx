"use client";

import { Heart } from "lucide-react";
import { useApp } from "./AppProvider";
import { cn } from "@/lib/utils";

export function FavouriteButton({
  kind,
  targetId,
  label,
  className,
}: {
  kind: "restaurant" | "dish";
  targetId: string;
  label?: string;
  className?: string;
}) {
  const { favRestaurantIds, favDishIds, toggleFavRestaurant, toggleFavDish } = useApp();
  const key = targetId.toUpperCase();
  const active = kind === "restaurant" ? favRestaurantIds.has(key) : favDishIds.has(key);

  const handleClick = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (kind === "restaurant") toggleFavRestaurant(targetId);
    else toggleFavDish(targetId);
  };

  return (
    <button
      type="button"
      onClick={handleClick}
      aria-label={active ? `Remove ${label || kind} from favourites` : `Add ${label || kind} to favourites`}
      aria-pressed={active}
      title={active ? "Remove from favourites" : "Save to favourites"}
      className={cn(
        "flex h-8 w-8 items-center justify-center rounded-full border border-black/5 bg-white/95 shadow-sm backdrop-blur-sm transition-transform duration-200 hover:scale-110 active:scale-95",
        active ? "text-rose-600" : "text-ink-muted hover:text-rose-500",
        className
      )}
    >
      <Heart className={cn("h-4 w-4 transition-colors", active && "fill-rose-600 text-rose-600")} />
    </button>
  );
}
