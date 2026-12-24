"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Sparkles,
  ShoppingBag,
  UtensilsCrossed,
  PackageCheck,
  User,
  LogOut,
  Menu,
  X,
  Tag,
  LifeBuoy,
  MapPin,
  ChevronDown,
} from "lucide-react";
import { useState } from "react";
import { useApp } from "./AppProvider";
import { NotificationBell } from "./NotificationBell";
import { cn } from "@/lib/utils";

export function BrandLogo({ compact = false }: { compact?: boolean }) {
  return (
    <Link href="/" className="group flex shrink-0 items-center gap-2.5">
      <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand text-brand-accent shadow-sm ring-1 ring-brand-accent/40 transition-transform group-hover:scale-105">
        <Sparkles className="h-5 w-5" />
      </span>
      {!compact && (
        <span className="flex flex-col leading-none">
          <span className="text-[17px] font-bold tracking-tight text-ink">
            twiggy<span className="text-brand-accent">.</span>
          </span>
          <span className="text-[10px] font-semibold uppercase tracking-[0.18em] text-gold-dark">
            genie
          </span>
        </span>
      )}
    </Link>
  );
}

export function Navbar() {
  const pathname = usePathname();
  const { user, cart, logout } = useApp();
  const [open, setOpen] = useState(false);

  const links = [
    { href: "/restaurants", label: "Explore", icon: UtensilsCrossed },
    { href: "/chat", label: "Genie AI", icon: Sparkles },
    { href: "/offers", label: "Offers", icon: Tag },
    { href: "/orders", label: "Orders", icon: PackageCheck },
    { href: "/support", label: "Support", icon: LifeBuoy },
  ];

  return (
    <header className="sticky top-0 z-40 border-b border-line bg-white/95 shadow-[0_1px_8px_rgba(11,11,11,0.04)] backdrop-blur-md">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-3 px-4 sm:px-6 lg:px-8">
        {/* Left: Logo + Swiggy-style Location selector */}
        <div className="flex min-w-0 items-center gap-3 sm:gap-5">
          <BrandLogo />

          <Link
            href={user ? "/addresses" : "/auth"}
            className="hidden items-center gap-1.5 rounded-full border border-line bg-cream px-3 py-1.5 text-xs transition hover:border-brand-accent sm:inline-flex"
            title="Delivery location"
          >
            <MapPin className="h-3.5 w-3.5 shrink-0 text-gold-dark" />
            <span className="max-w-[130px] truncate font-semibold text-ink">
              {user ? user.city : "Select location"}
            </span>
            <ChevronDown className="h-3 w-3 text-ink-muted" />
          </Link>
        </div>

        {/* Center: Primary Navigation */}
        <nav className="hidden items-center gap-1 lg:flex">
          {links.map((item) => {
            const active =
              pathname === item.href ||
              (item.href !== "/" && pathname?.startsWith(item.href));
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  "flex items-center gap-1.5 rounded-full px-3.5 py-2 text-sm font-medium transition-colors",
                  active
                    ? "bg-brand text-brand-accent"
                    : "text-ink-charcoal hover:bg-cream hover:text-ink"
                )}
              >
                <Icon className="h-3.5 w-3.5" />
                {item.label}
              </Link>
            );
          })}
        </nav>

        {/* Right: Actions */}
        <div className="hidden items-center gap-2 md:flex">
          {user ? (
            <>
              <NotificationBell />
              <Link
                href={cart.item_count > 0 ? "/checkout" : "/chat"}
                className={cn(
                  "relative flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-sm font-semibold transition",
                  cart.item_count > 0
                    ? "bg-brand-accent text-ink hover:bg-brand-accent-dark"
                    : "border border-line bg-white text-ink hover:border-brand-accent"
                )}
              >
                <ShoppingBag className="h-4 w-4" />
                <span>{cart.item_count > 0 ? `${cart.item_count} · Cart` : "0"}</span>
              </Link>
              <Link
                href="/profile"
                className="flex items-center gap-2 rounded-full border border-line bg-white pl-1.5 pr-3.5 py-1 text-sm font-medium text-ink transition hover:border-brand-accent"
              >
                <span className="flex h-7 w-7 items-center justify-center rounded-full bg-brand text-xs font-bold text-brand-accent">
                  {(user.full_name || user.email).slice(0, 1).toUpperCase()}
                </span>
                <span className="max-w-[90px] truncate">{user.full_name?.split(" ")[0] || "Account"}</span>
              </Link>
              <button
                onClick={logout}
                title="Sign out"
                aria-label="Sign out"
                className="flex h-9 w-9 items-center justify-center rounded-full border border-line bg-white text-ink-muted transition hover:border-red-200 hover:text-red-600"
              >
                <LogOut className="h-4 w-4" />
              </button>
            </>
          ) : (
            <>
              <Link
                href="/auth"
                className="rounded-full px-4 py-2 text-sm font-semibold text-ink transition hover:bg-cream"
              >
                Sign in
              </Link>
              <Link
                href="/chat"
                className="inline-flex items-center gap-1.5 rounded-full bg-brand-accent px-5 py-2 text-sm font-bold text-ink shadow-sm transition hover:bg-brand-accent-dark"
              >
                <Sparkles className="h-3.5 w-3.5" />
                Ask Genie
              </Link>
            </>
          )}
        </div>

        {/* Mobile Right */}
        <div className="flex items-center gap-2 md:hidden">
          {user && <NotificationBell />}
          <Link
            href={cart.item_count > 0 ? "/checkout" : "/chat"}
            aria-label="Cart"
            className={cn(
              "relative flex h-9 items-center gap-1 rounded-full px-2.5 text-xs font-bold",
              cart.item_count > 0
                ? "bg-brand-accent text-ink"
                : "border border-line bg-white text-ink"
            )}
          >
            <ShoppingBag className="h-4 w-4" />
            <span>{cart.item_count}</span>
          </Link>
          <button
            onClick={() => setOpen((v) => !v)}
            className="flex h-9 w-9 items-center justify-center rounded-xl border border-line bg-white text-ink"
            aria-label="Toggle menu"
          >
            {open ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
          </button>
        </div>
      </div>

      {/* Mobile Drawer */}
      {open && (
        <div className="border-t border-line bg-white px-4 py-3 md:hidden">
          <div className="flex flex-col gap-1">
            {links.map((item) => {
              const Icon = item.icon;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => setOpen(false)}
                  className="flex items-center gap-2 rounded-xl px-3 py-2.5 text-sm font-medium text-ink hover:bg-cream"
                >
                  <Icon className="h-4 w-4 text-gold-dark" />
                  {item.label}
                </Link>
              );
            })}
            <Link
              href={user ? "/addresses" : "/auth"}
              onClick={() => setOpen(false)}
              className="flex items-center gap-2 rounded-xl px-3 py-2.5 text-sm font-medium text-ink hover:bg-cream"
            >
              <MapPin className="h-4 w-4 text-gold-dark" />
              {user ? `Deliver to: ${user.city}` : "Select location"}
            </Link>
            <Link
              href={user ? "/profile" : "/auth"}
              onClick={() => setOpen(false)}
              className="flex items-center gap-2 rounded-xl px-3 py-2.5 text-sm font-medium text-ink hover:bg-cream"
            >
              <User className="h-4 w-4 text-gold-dark" />
              {user ? `Profile (${user.city})` : "Sign in / Sign up"}
            </Link>
          </div>
        </div>
      )}
    </header>
  );
}
