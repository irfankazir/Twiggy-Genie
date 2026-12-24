"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Home, Search, Sparkles, PackageCheck, User } from "lucide-react";
import { useApp } from "./AppProvider";
import { cn } from "@/lib/utils";

export function MobileBottomNav() {
  const pathname = usePathname();
  const { user } = useApp();

  // Keep admin dashboard free of customer bottom nav
  if (pathname?.startsWith("/admin")) return null;

  const items = [
    { href: "/", label: "Home", icon: Home },
    { href: "/restaurants", label: "Search", icon: Search },
    { href: "/chat", label: "Genie", icon: Sparkles, featured: true },
    { href: "/orders", label: "Orders", icon: PackageCheck },
    { href: user ? "/profile" : "/auth", label: "Profile", icon: User },
  ];

  return (
    <nav
      aria-label="Mobile navigation"
      className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-white/95 backdrop-blur-md md:hidden"
    >
      <div className="mx-auto grid max-w-md grid-cols-5 items-center px-2 py-1.5">
        {items.map((item) => {
          const Icon = item.icon;
          const active =
            item.href === "/"
              ? pathname === "/"
              : Boolean(pathname?.startsWith(item.href));

          if (item.featured) {
            return (
              <Link
                key={item.href}
                href={item.href}
                className="flex flex-col items-center justify-center gap-0.5 py-0.5"
              >
                <span
                  className={cn(
                    "flex h-10 w-10 items-center justify-center rounded-2xl shadow-sm transition",
                    active
                      ? "bg-brand-accent text-ink"
                      : "bg-brand text-brand-accent"
                  )}
                >
                  <Icon className="h-5 w-5" />
                </span>
                <span
                  className={cn(
                    "text-[10px] font-bold",
                    active ? "text-ink" : "text-ink-muted"
                  )}
                >
                  {item.label}
                </span>
              </Link>
            );
          }

          return (
            <Link
              key={item.href}
              href={item.href}
              className={cn(
                "flex flex-col items-center justify-center gap-1 rounded-xl py-1.5 transition",
                active ? "text-ink" : "text-ink-muted"
              )}
            >
              <Icon
                className={cn(
                  "h-5 w-5",
                  active && "text-gold-dark"
                )}
              />
              <span className={cn("text-[10px]", active ? "font-bold" : "font-medium")}>
                {item.label}
              </span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
