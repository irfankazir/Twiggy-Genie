"use client";

import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import { api, favouritesApi, getStoredToken, setStoredToken } from "@/lib/api";
import type { Cart, UserProfile } from "@/types";

interface AppContextValue {
  user: UserProfile | null;
  token: string | null;
  loadingAuth: boolean;
  cart: Cart;
  toast: { message: string; type: "success" | "error" | "info" } | null;
  showToast: (message: string, type?: "success" | "error" | "info") => void;
  setSession: (token: string, user: UserProfile) => void;
  logout: () => void;
  refreshUser: () => Promise<void>;
  refreshCart: () => Promise<void>;
  setCart: React.Dispatch<React.SetStateAction<Cart>>;
  addDishToCart: (dishId: string, quantity?: number, replaceIfDifferent?: boolean) => Promise<boolean>;
  favRestaurantIds: Set<string>;
  favDishIds: Set<string>;
  toggleFavRestaurant: (restaurantId: string) => Promise<void>;
  toggleFavDish: (dishId: string) => Promise<void>;
  refreshFavourites: () => Promise<void>;
}

const EMPTY_CART: Cart = {
  restaurant_id: null,
  restaurant_name: null,
  restaurant_is_open: null,
  cuisine: null,
  items: [],
  item_count: 0,
  subtotal: 0,
  delivery_fee: 0,
  platform_fee: 0,
  taxes: 0,
  total: 0,
  eta_minutes: null,
  distance_km: null,
  requires_high_value_ack: false,
  validation_ok: true,
  validation_messages: [],
  active_confirmation_id: null,
};

const AppContext = createContext<AppContextValue | undefined>(undefined);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [loadingAuth, setLoadingAuth] = useState(true);
  const [cart, setCart] = useState<Cart>(EMPTY_CART);
  const [favRestaurantIds, setFavRestaurantIds] = useState<Set<string>>(new Set());
  const [favDishIds, setFavDishIds] = useState<Set<string>>(new Set());
  const [toast, setToast] = useState<{ message: string; type: "success" | "error" | "info" } | null>(null);

  const showToast = useCallback((message: string, type: "success" | "error" | "info" = "info") => {
    setToast({ message, type });
    setTimeout(() => {
      setToast((prev) => (prev?.message === message ? null : prev));
    }, 3800);
  }, []);

  const refreshCart = useCallback(async () => {
    if (!getStoredToken()) {
      setCart(EMPTY_CART);
      return;
    }
    try {
      const data = await api.getCart();
      setCart(data);
    } catch {
      // ignore if logged out
    }
  }, []);

  const refreshFavourites = useCallback(async () => {
    if (!getStoredToken()) {
      setFavRestaurantIds(new Set());
      setFavDishIds(new Set());
      return;
    }
    try {
      const [fr, fd] = await Promise.all([
        favouritesApi.listRestaurants(),
        favouritesApi.listDishes(),
      ]);
      setFavRestaurantIds(new Set((fr.restaurants || []).map((r: any) => String(r.restaurant_id).toUpperCase())));
      setFavDishIds(new Set((fd.dishes || []).map((d: any) => String(d.dish_id).toUpperCase())));
    } catch {
      // ignore if logged out
    }
  }, []);

  const refreshUser = useCallback(async () => {
    const t = getStoredToken();
    if (!t) {
      setUser(null);
      setToken(null);
      setFavRestaurantIds(new Set());
      setFavDishIds(new Set());
      setLoadingAuth(false);
      return;
    }
    try {
      const me = await api.me();
      setUser(me);
      setToken(t);
      await Promise.all([refreshCart(), refreshFavourites()]);
    } catch {
      setStoredToken(null);
      setUser(null);
      setToken(null);
      setCart(EMPTY_CART);
      setFavRestaurantIds(new Set());
      setFavDishIds(new Set());
    } finally {
      setLoadingAuth(false);
    }
  }, [refreshCart, refreshFavourites]);

  useEffect(() => {
    refreshUser();
  }, [refreshUser]);

  const setSession = useCallback(
    (newToken: string, newUser: UserProfile) => {
      setStoredToken(newToken);
      setToken(newToken);
      setUser(newUser);
      refreshCart();
      refreshFavourites();
    },
    [refreshCart, refreshFavourites]
  );

  const logout = useCallback(() => {
    setStoredToken(null);
    setToken(null);
    setUser(null);
    setCart(EMPTY_CART);
    setFavRestaurantIds(new Set());
    setFavDishIds(new Set());
    showToast("Signed out safely.", "info");
  }, [showToast]);

  const toggleFavRestaurant = useCallback(
    async (restaurantId: string) => {
      if (!getStoredToken()) {
        showToast("Please sign in to save favourite restaurants.", "info");
        return;
      }
      const rid = restaurantId.toUpperCase();
      const wasFav = favRestaurantIds.has(rid);
      setFavRestaurantIds((prev) => {
        const next = new Set(prev);
        if (wasFav) next.delete(rid);
        else next.add(rid);
        return next;
      });
      try {
        if (wasFav) {
          await favouritesApi.removeRestaurant(rid);
          showToast("Removed restaurant from favourites.", "info");
        } else {
          await favouritesApi.addRestaurant(rid);
          showToast("Saved restaurant to favourites!", "success");
        }
      } catch {
        // Roll back on API failure
        setFavRestaurantIds((prev) => {
          const next = new Set(prev);
          if (wasFav) next.add(rid);
          else next.delete(rid);
          return next;
        });
        showToast("Could not update favourites.", "error");
      }
    },
    [favRestaurantIds, showToast]
  );

  const toggleFavDish = useCallback(
    async (dishId: string) => {
      if (!getStoredToken()) {
        showToast("Please sign in to save favourite dishes.", "info");
        return;
      }
      const did = dishId.toUpperCase();
      const wasFav = favDishIds.has(did);
      setFavDishIds((prev) => {
        const next = new Set(prev);
        if (wasFav) next.delete(did);
        else next.add(did);
        return next;
      });
      try {
        if (wasFav) {
          await favouritesApi.removeDish(did);
          showToast("Removed dish from favourites.", "info");
        } else {
          await favouritesApi.addDish(did);
          showToast("Saved dish to favourites!", "success");
        }
      } catch {
        // Roll back on API failure
        setFavDishIds((prev) => {
          const next = new Set(prev);
          if (wasFav) next.add(did);
          else next.delete(did);
          return next;
        });
        showToast("Could not update favourites.", "error");
      }
    },
    [favDishIds, showToast]
  );

  const addDishToCart = useCallback(
    async (dishId: string, quantity = 1, replaceIfDifferent = false): Promise<boolean> => {
      if (!getStoredToken()) {
        showToast("Please sign in to add dishes to your cart.", "error");
        return false;
      }
      try {
        const res = await api.addToCart(dishId, quantity, replaceIfDifferent);
        setCart(res.cart);
        showToast("Added to your cart!", "success");
        return true;
      } catch (err: unknown) {
        const e = err as { message?: string; code?: string };
        if (e.code === "different_restaurant" && !replaceIfDifferent) {
          const confirmReplace = window.confirm(
            `${e.message}\n\nReplace your current cart with this restaurant?`
          );
          if (confirmReplace) {
            return addDishToCart(dishId, quantity, true);
          }
          return false;
        }
        showToast(e.message || "Could not add dish to cart.", "error");
        return false;
      }
    },
    [showToast]
  );

  return (
    <AppContext.Provider
      value={{
        user,
        token,
        loadingAuth,
        cart,
        toast,
        showToast,
        setSession,
        logout,
        refreshUser,
        refreshCart,
        setCart,
        addDishToCart,
        favRestaurantIds,
        favDishIds,
        toggleFavRestaurant,
        toggleFavDish,
        refreshFavourites,
      }}
    >
      {children}
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 max-w-sm animate-in fade-in slide-in-from-bottom-2">
          <div
            className={`rounded-2xl border px-4 py-3 text-sm font-medium shadow-card ${
              toast.type === "error"
                ? "border-red-200 bg-red-50 text-red-900"
                : toast.type === "success"
                ? "border-brand/20 bg-brand text-white"
                : "border-line bg-white text-ink"
            }`}
          >
            {toast.message}
          </div>
        </div>
      )}
    </AppContext.Provider>
  );
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error("useApp must be used inside AppProvider");
  return ctx;
}
