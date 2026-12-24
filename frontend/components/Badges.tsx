"use client";

import { Flame, ShieldCheck, ShieldAlert, Leaf } from "lucide-react";
import { cn } from "@/lib/utils";

export function DietDot({ vegType, jainFriendly }: { vegType: string; jainFriendly?: boolean }) {
  const t = (vegType || "").toLowerCase();
  const color =
    t === "veg"
      ? "border-emerald-600 text-emerald-600"
      : t === "egg"
      ? "border-amber-500 text-amber-500"
      : "border-red-600 text-red-600";
  const dot =
    t === "veg" ? "bg-emerald-600" : t === "egg" ? "bg-amber-500" : "bg-red-600";

  return (
    <span className="inline-flex items-center gap-1.5">
      <span
        title={t === "veg" ? "Vegetarian" : t === "egg" ? "Contains egg" : "Non-vegetarian"}
        className={cn("inline-flex h-4 w-4 items-center justify-center rounded-[4px] border", color)}
      >
        <span className={cn("h-2 w-2 rounded-full", dot)} />
      </span>
      {jainFriendly && (
        <span className="inline-flex items-center gap-0.5 rounded-full bg-brand-accent-soft px-2 py-0.5 text-[10px] font-semibold text-brand">
          <Leaf className="h-2.5 w-2.5" />
          Jain
        </span>
      )}
    </span>
  );
}

export function SpiceIndicator({ level }: { level: number }) {
  const clamped = Math.max(0, Math.min(5, Math.round(level)));
  if (clamped === 0) {
    return <span className="text-[11px] text-ink-muted">No spice</span>;
  }
  return (
    <span className="inline-flex items-center gap-0.5" title={`Spice level ${clamped}/5`}>
      {Array.from({ length: clamped }).map((_, i) => (
        <Flame
          key={i}
          className={cn(
            "h-3 w-3",
            clamped >= 4 ? "fill-orange-500 text-orange-500" : "fill-amber-400 text-amber-400"
          )}
        />
      ))}
    </span>
  );
}

export function SafetyBadge({
  safe = true,
  label,
}: {
  safe?: boolean;
  label?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium",
        safe
          ? "bg-emerald-50 text-emerald-800 border border-emerald-200/70"
          : "bg-red-50 text-red-700 border border-red-200"
      )}
    >
      {safe ? (
        <ShieldCheck className="h-3 w-3 text-emerald-600" />
      ) : (
        <ShieldAlert className="h-3 w-3 text-red-600" />
      )}
      {label || (safe ? "Allergen safe" : "Restricted")}
    </span>
  );
}
