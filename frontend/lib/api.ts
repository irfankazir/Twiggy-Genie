import type {
  Cart,
  ChatMessage,
  ConversationSummary,
  Dish,
  MenuResponse,
  Order,
  OrderPreview,
  Restaurant,
  UserProfile,
} from "@/types";

export const API_BASE =
  process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, "") || "http://localhost:8000";

const TOKEN_KEY = "twiggy_genie_token";

export function getStoredToken(): string | null {
  if (typeof window === "undefined") return null;
  return window.localStorage.getItem(TOKEN_KEY);
}

export function setStoredToken(token: string | null): void {
  if (typeof window === "undefined") return;
  if (token) window.localStorage.setItem(TOKEN_KEY, token);
  else window.localStorage.removeItem(TOKEN_KEY);
}

export class ApiError extends Error {
  status: number;
  code?: string;
  details?: Record<string, unknown>;
  constructor(message: string, status: number, code?: string, details?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = getStoredToken();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(options.headers as Record<string, string>),
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers,
  });

  if (!res.ok) {
    let msg = `Request failed (${res.status})`;
    let code: string | undefined;
    let details: Record<string, unknown> | undefined;
    try {
      const body = await res.json();
      if (typeof body.detail === "string") {
        msg = body.detail;
      } else if (body.detail && typeof body.detail === "object") {
        msg = body.detail.message || msg;
        code = body.detail.code;
        details = body.detail.details;
      } else if (body.message) {
        msg = body.message;
      }
    } catch {
      // ignore json parse error
    }
    throw new ApiError(msg, res.status, code, details);
  }
  return res.json() as Promise<T>;
}

const CLIENT_CACHE_TTL_MS = 30_000;
const _clientCache = new Map<string, { ts: number; data: unknown }>();

function _getCached<T>(key: string): T | null {
  const entry = _clientCache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.ts > CLIENT_CACHE_TTL_MS) {
    _clientCache.delete(key);
    return null;
  }
  return entry.data as T;
}

function _setCached(key: string, data: unknown): void {
  _clientCache.set(key, { ts: Date.now(), data });
}

export const api = {
  // Auth
  register: (data: {
    email: string;
    password: string;
    full_name: string;
    address: string;
    city: string;
    diet: string;
    allergens: string[];
    default_budget: number;
  }) =>
    request<{ token: string; user: UserProfile }>("/api/auth/register", {
      method: "POST",
      body: JSON.stringify(data),
    }),

  login: (email: string, password: string) =>
    request<{ token: string; user: UserProfile }>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    }),

  me: () => request<UserProfile>("/api/auth/me"),

  updateProfile: (data: Partial<UserProfile>) =>
    request<UserProfile>("/api/auth/me", {
      method: "PATCH",
      body: JSON.stringify(data),
    }),

  health: () =>
    request<{
      status: string;
      restaurants_seeded: number;
      llm_provider: string;
      llm_configured: boolean;
      mcp_server_url: string;
    }>("/health"),

  // Restaurants & Dishes
  restaurantsMeta: () =>
    request<{
      total_restaurants: number;
      open_restaurants: number;
      closed_restaurants: number;
      cities: string[];
      cuisines: string[];
    }>("/api/restaurants/meta"),

  restaurants: async (params: Record<string, string | number | boolean | undefined> = {}) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== "") qs.set(k, String(v));
    });
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    const cacheKey = `rests:${getStoredToken() ? "auth" : "guest"}:${suffix}`;
    const cached = _getCached<Restaurant[]>(cacheKey);
    if (cached) return cached;
    const data = await request<Restaurant[]>(`/api/restaurants${suffix}`);
    _setCached(cacheKey, data);
    return data;
  },

  menu: async (
    restaurantId: string,
    params: Record<string, string | number | boolean | undefined> = {}
  ) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== "") qs.set(k, String(v));
    });
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    const cacheKey = `menu:${getStoredToken() ? "auth" : "guest"}:${restaurantId}:${suffix}`;
    const cached = _getCached<MenuResponse>(cacheKey);
    if (cached) return cached;
    const data = await request<MenuResponse>(`/api/restaurants/${encodeURIComponent(restaurantId)}/menu${suffix}`);
    _setCached(cacheKey, data);
    return data;
  },

  dishes: (params: Record<string, string | number | boolean | undefined> = {}) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== "") qs.set(k, String(v));
    });
    return request<Dish[]>(`/api/dishes?${qs.toString()}`);
  },

  // Cart
  getCart: () => request<Cart>("/api/cart"),

  addToCart: (dishId: string, quantity = 1, replaceIfDifferent = false) =>
    request<{ cart: Cart; added_item: Record<string, unknown> }>("/api/cart/items", {
      method: "POST",
      body: JSON.stringify({
        dish_id: dishId,
        quantity,
        replace_cart_if_different_restaurant: replaceIfDifferent,
      }),
    }),

  updateCartItem: (dishId: string, quantity: number) =>
    request<Cart>(`/api/cart/items/${encodeURIComponent(dishId)}`, {
      method: "PATCH",
      body: JSON.stringify({ quantity }),
    }),

  removeCartItem: (dishId: string) =>
    request<Cart>(`/api/cart/items/${encodeURIComponent(dishId)}`, {
      method: "DELETE",
    }),

  clearCart: () => request<Cart>("/api/cart", { method: "DELETE" }),

  // Orders
  previewOrder: (deliveryInstructions = "") =>
    request<OrderPreview>("/api/orders/preview", {
      method: "POST",
      body: JSON.stringify({ delivery_instructions: deliveryInstructions }),
    }),

  placeOrder: (confirmationId: string, highValueAcknowledged = false) =>
    request<Order>("/api/orders", {
      method: "POST",
      body: JSON.stringify({
        confirmation_id: confirmationId,
        high_value_acknowledged: highValueAcknowledged,
      }),
    }),

  listOrders: () => request<Order[]>("/api/orders"),

  trackOrder: (orderId: string) =>
    request<Order>(`/api/orders/${encodeURIComponent(orderId)}`),

  cancelOrder: (orderId: string) =>
    request<{ cancelled: boolean; message: string; order: Order }>(
      `/api/orders/${encodeURIComponent(orderId)}/cancel`,
      { method: "POST" }
    ),

  // Saved Addresses
  listAddresses: () =>
    request<
      {
        id: string;
        label: string;
        address_line: string;
        city: string;
        lat: number;
        lng: number;
        is_default: boolean;
      }[]
    >("/api/addresses"),

  createAddress: (data: {
    label: string;
    address_line: string;
    city: string;
    lat: number;
    lng: number;
    is_default?: boolean;
  }) =>
    request<{
      id: string;
      label: string;
      address_line: string;
      city: string;
      lat: number;
      lng: number;
      is_default: boolean;
    }>("/api/addresses", {
      method: "POST",
      body: JSON.stringify(data),
    }),

  setDefaultAddress: (id: string) =>
    request<{ id: string; is_default: boolean }>(
      `/api/addresses/${encodeURIComponent(id)}/set-default`,
      { method: "POST" }
    ),

  deleteAddress: (id: string) =>
    request<{ deleted: boolean }>(`/api/addresses/${encodeURIComponent(id)}`, {
      method: "DELETE",
    }),

  // Maps & Routing
  geocodeAddress: (q: string, city?: string) => {
    const qs = new URLSearchParams({ q });
    if (city) qs.set("city", city);
    return request<{
      ok: boolean;
      source: string;
      message?: string;
      results: { display_name: string; lat: number; lng: number; city: string }[];
    }>(`/api/maps/geocode?${qs.toString()}`);
  },

  getRoute: (restaurantId: string, lat?: number, lng?: number) => {
    const qs = new URLSearchParams({ restaurant_id: restaurantId });
    if (lat !== undefined && lng !== undefined) {
      qs.set("lat", String(lat));
      qs.set("lng", String(lng));
    }
    return request<{
      restaurant: { id: string; name: string; city: string; lat: number; lng: number; directions_url: string };
      destination: { label: string; lat: number; lng: number };
      distance_km: number;
      travel_minutes: number;
      route_source: string;
      polyline: [number, number][];
      notice?: string | null;
    }>(`/api/maps/route?${qs.toString()}`);
  },

  getOrderTrackingMap: (orderId: string) =>
    request<{
      order_id: string;
      status: string;
      eta_minutes: number;
      restaurant: { id: string; name: string; city: string; lat: number; lng: number; directions_url: string };
      destination: { label: string; lat: number; lng: number };
      distance_km: number;
      distance_remaining_km: number | null;
      travel_minutes: number;
      route_source: string;
      polyline: [number, number][];
      rider: { lat: number; lng: number; progress_percent: number; simulated: boolean; label: string } | null;
      simulated_tracking: boolean;
      notice?: string | null;
    }>(`/api/orders/${encodeURIComponent(orderId)}/tracking-map`),

  // Payments
  paymentConfig: () =>
    request<{
      razorpay_configured: boolean;
      mode: string;
      razorpay_key_id: string | null;
      currency: string;
      supported_methods: { id: string; label: string; description: string; online: boolean; available: boolean }[];
    }>("/api/payments/config"),

  listPayments: () =>
    request<
      {
        payment_id: string;
        order_id: string | null;
        confirmation_id: string;
        gateway: string;
        gateway_order_id: string | null;
        gateway_payment_id: string | null;
        signature_verified: boolean;
        amount: number;
        currency: string;
        payment_method: string;
        status: string;
        failure_reason: string | null;
        created_at: string;
      }[]
    >("/api/payments"),

  createPaymentOrder: (data: {
    confirmation_id: string;
    payment_method: string;
    idempotency_key?: string;
    high_value_acknowledged?: boolean;
  }) =>
    request<{
      payment: {
        payment_id: string;
        gateway_order_id: string | null;
        amount: number;
        currency: string;
        payment_method: string;
        status: string;
      };
      razorpay_key_id: string | null;
      amount_paise?: number;
      duplicate_prevented: boolean;
    }>("/api/payments/create-order", {
      method: "POST",
      body: JSON.stringify(data),
    }),

  verifyPayment: (data: {
    payment_id: string;
    razorpay_order_id: string;
    razorpay_payment_id: string;
    razorpay_signature: string;
    high_value_acknowledged?: boolean;
  }) =>
    request<{
      verified: boolean;
      duplicate_prevented: boolean;
      payment: { payment_id: string; status: string; gateway_payment_id: string | null; order_id: string | null };
      order?: Order;
      order_id?: string;
    }>("/api/payments/verify", {
      method: "POST",
      body: JSON.stringify(data),
    }),

  confirmCodPayment: (data: {
    confirmation_id: string;
    high_value_acknowledged?: boolean;
    idempotency_key?: string;
  }) =>
    request<{
      confirmed: boolean;
      duplicate_prevented: boolean;
      payment: { payment_id: string; status: string; payment_method: string; order_id: string | null };
      order?: Order;
      order_id?: string;
    }>("/api/payments/cod/confirm", {
      method: "POST",
      body: JSON.stringify(data),
    }),

  failPayment: (paymentId: string, reason: string) =>
    request(`/api/payments/${encodeURIComponent(paymentId)}/fail`, {
      method: "POST",
      body: JSON.stringify({ reason }),
    }),

  // Recommendations Engine
  recRestaurants: (params: Record<string, string | number | undefined> = {}) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== "") qs.set(k, String(v));
    });
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return request<{
      items: (Restaurant & { reasons: string[]; score: number; user_feedback?: string | null })[];
      data_source: string;
      personalized: boolean;
    }>(`/api/recommendations/restaurants${suffix}`);
  },

  recDishes: (params: Record<string, string | number | undefined> = {}) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== "") qs.set(k, String(v));
    });
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return request<{
      items: (Dish & {
        cuisine?: string;
        reasons: string[];
        score: number;
        user_feedback?: string | null;
        allergen_verified?: boolean;
        order_count?: number | null;
      })[];
      data_source: string;
      personalized: boolean;
    }>(`/api/recommendations/dishes${suffix}`);
  },

  recTrending: (limit = 6) =>
    request<{
      popular_near_you: {
        data_source: string;
        label: string;
        items: (Restaurant & { reasons: string[]; score: number; user_feedback?: string | null })[];
      };
      trending_dishes: {
        data_source: string;
        label: string;
        items: (Dish & {
          cuisine?: string;
          reasons: string[];
          score: number;
          user_feedback?: string | null;
          allergen_verified?: boolean;
          order_count?: number | null;
        })[];
      };
      frequently_ordered: { data_source: string; label: string; items: (Dish & { reasons: string[] })[] };
      recently_viewed: { data_source: string; label: string; items: (Dish & { reasons: string[] })[] };
      similar_to_favourites: { data_source: string; label: string; items: (Dish & { reasons: string[] })[] };
    }>(`/api/recommendations/trending?limit=${limit}`),

  recSimilar: (dishId: string, limit = 6) =>
    request<{
      ok: boolean;
      reference_dish: { id: string; name: string; cuisine: string };
      items: (Dish & { cuisine?: string; reasons: string[]; score: number; user_feedback?: string | null })[];
    }>(`/api/recommendations/similar/${encodeURIComponent(dishId)}?limit=${limit}`),

  recFeedback: (target_type: "dish" | "restaurant", target_id: string, feedback: "like" | "dislike" | "favorite" | "clear") =>
    request<{ target_type: string; target_id: string; feedback: string | null }>(
      "/api/recommendations/feedback",
      { method: "POST", body: JSON.stringify({ target_type, target_id, feedback }) }
    ),

  recordView: (target_type: "dish" | "restaurant", target_id: string) =>
    request("/api/recommendations/view", {
      method: "POST",
      body: JSON.stringify({ target_type, target_id }),
    }),

  // Preferences & Food Safety (Module 2)
  getPreferences: () =>
    request<{
      user_id: string;
      diet: string;
      allergens: string[];
      other_allergens: string[];
      dietary_notes: string;
      default_budget: number;
      diet_catalog: { id: string; label: string; description: string }[];
      allergen_catalog: { id: string; label: string }[];
    }>("/api/preferences"),

  updatePreferences: (data: {
    diet?: string;
    allergens?: string[];
    other_allergens?: string[];
    dietary_notes?: string;
    default_budget?: number;
  }) =>
    request<{
      diet: string;
      allergens: string[];
      other_allergens: string[];
      dietary_notes: string;
      default_budget: number;
    }>("/api/preferences", {
      method: "PUT",
      body: JSON.stringify(data),
    }),

  validateFoodSafety: (dish_ids: string[]) =>
    request<{
      user_diet: string;
      user_allergens: string[];
      other_allergens: string[];
      results: {
        dish_id: string;
        dish_name?: string;
        restaurant_name?: string;
        status: "SAFE" | "UNSAFE" | "UNKNOWN";
        diet_message?: string;
        allergen_message?: string;
        allergen_conflicts?: string[];
        metadata_note?: string;
        found: boolean;
      }[];
    }>("/api/food-safety/validate", {
      method: "POST",
      body: JSON.stringify({ dish_ids }),
    }),

  getSafeAlternatives: (dish_id: string) =>
    request<{
      reference_dish: { id: string; name: string };
      alternatives: {
        id: string;
        name: string;
        restaurant_name: string;
        price: number;
        rating: number;
        dish_image_url?: string | null;
      }[];
    }>(`/api/food-safety/alternatives/${encodeURIComponent(dish_id)}`),

  // Conversations
  listConversations: () => request<ConversationSummary[]>("/api/conversations"),

  createConversation: (title = "New craving") =>
    request<ConversationSummary>("/api/conversations", {
      method: "POST",
      body: JSON.stringify({ title }),
    }),

  deleteConversation: (id: string) =>
    request<{ deleted: boolean }>(`/api/conversations/${encodeURIComponent(id)}`, {
      method: "DELETE",
    }),

  getMessages: (conversationId: string) =>
    request<ChatMessage[]>(
      `/api/conversations/${encodeURIComponent(conversationId)}/messages`
    ),
};

export interface StreamHandlers {
  onConversation?: (data: { conversation_id: string }) => void;
  onStatus?: (data: { message: string }) => void;
  onRecommendations?: (data: { items: Dish[] }) => void;
  onToolStart?: (data: { tool: string; input: Record<string, unknown> }) => void;
  onToolEnd?: (data: {
    tool: string;
    input: Record<string, unknown>;
    output_summary: string;
    status: string;
    latency_ms?: number;
  }) => void;
  onToken?: (data: { text: string }) => void;
  onDone?: (data: {
    conversation_id: string;
    message_id: string;
    content: string;
    tool_traces: unknown[];
    recommendations?: Dish[];
    order_preview?: OrderPreview | null;
    placed_order?: Order | null;
    cart_updated?: boolean;
  }) => void;
  onError?: (data: { code?: string; message: string }) => void;
}

export const notificationsApi = {
  list: (opts?: { unreadOnly?: boolean; limit?: number; offset?: number }) => {
    const qs = new URLSearchParams();
    if (opts?.unreadOnly) qs.set("unread_only", "true");
    if (opts?.limit) qs.set("limit", String(opts.limit));
    if (opts?.offset) qs.set("offset", String(opts.offset));
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return request<{
      notifications: import("@/types").AppNotification[];
      total: number;
      unread_count: number;
    }>(`/api/notifications${suffix}`);
  },

  unreadCount: () =>
    request<{ unread_count: number }>("/api/notifications/unread-count"),

  markRead: (notificationId: string) =>
    request<{
      notification: import("@/types").AppNotification;
      unread_count: number;
    }>(`/api/notifications/${encodeURIComponent(notificationId)}/read`, {
      method: "PATCH",
    }),

  markAllRead: () =>
    request<{ marked_read: number; unread_count: number }>(
      "/api/notifications/read-all",
      { method: "PATCH" }
    ),

  getPreferences: () =>
    request<import("@/types").NotificationPreferences>("/api/notification-preferences"),

  updatePreferences: (data: Partial<import("@/types").NotificationPreferences>) =>
    request<import("@/types").NotificationPreferences>("/api/notification-preferences", {
      method: "PUT",
      body: JSON.stringify(data),
    }),
};

export const reviewsApi = {
  summary: (restaurantId: string) =>
    request<import("@/types").RatingSummary>(
      `/api/restaurants/${encodeURIComponent(restaurantId)}/rating-summary`
    ),

  eligibility: (restaurantId: string) =>
    request<import("@/types").ReviewEligibility>(
      `/api/restaurants/${encodeURIComponent(restaurantId)}/review-eligibility`
    ),

  list: (
    restaurantId: string,
    opts?: {
      sort?: "latest" | "highest" | "lowest" | "helpful";
      star?: number | null;
      verifiedOnly?: boolean;
      limit?: number;
      offset?: number;
    }
  ) => {
    const qs = new URLSearchParams();
    if (opts?.sort) qs.set("sort", opts.sort);
    if (opts?.star) qs.set("star", String(opts.star));
    if (opts?.verifiedOnly) qs.set("verified_only", "true");
    if (opts?.limit) qs.set("limit", String(opts.limit));
    if (opts?.offset) qs.set("offset", String(opts.offset));
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return request<{
      reviews: import("@/types").RestaurantReview[];
      total: number;
      limit: number;
      offset: number;
    }>(`/api/restaurants/${encodeURIComponent(restaurantId)}/reviews${suffix}`);
  },

  create: (
    restaurantId: string,
    data: {
      rating: number;
      review_text: string;
      order_id?: string;
      food_quality_rating?: number | null;
      delivery_rating?: number | null;
      service_rating?: number | null;
    }
  ) =>
    request<import("@/types").RestaurantReview>(
      `/api/restaurants/${encodeURIComponent(restaurantId)}/reviews`,
      { method: "POST", body: JSON.stringify(data) }
    ),

  update: (
    reviewId: string,
    data: {
      rating?: number;
      review_text?: string;
      food_quality_rating?: number | null;
      delivery_rating?: number | null;
      service_rating?: number | null;
    }
  ) =>
    request<import("@/types").RestaurantReview>(
      `/api/reviews/${encodeURIComponent(reviewId)}`,
      { method: "PUT", body: JSON.stringify(data) }
    ),

  delete: (reviewId: string) =>
    request<{ deleted: boolean; review_id: string }>(
      `/api/reviews/${encodeURIComponent(reviewId)}`,
      { method: "DELETE" }
    ),

  voteHelpful: (reviewId: string) =>
    request<{ review_id: string; helpful_count: number; voted_helpful_by_me: boolean }>(
      `/api/reviews/${encodeURIComponent(reviewId)}/helpful`,
      { method: "POST" }
    ),

  removeHelpful: (reviewId: string) =>
    request<{ review_id: string; helpful_count: number; voted_helpful_by_me: boolean }>(
      `/api/reviews/${encodeURIComponent(reviewId)}/helpful`,
      { method: "DELETE" }
    ),
};

export const couponsApi = {
  list: (restaurantId?: string) => {
    const qs = restaurantId ? `?restaurant_id=${encodeURIComponent(restaurantId)}` : "";
    return request<{ coupons: import("@/types").Coupon[] }>(`/api/coupons${qs}`);
  },
  validate: (code: string) =>
    request<{ valid: boolean; coupon: import("@/types").Coupon; discount_amount: number }>(
      "/api/coupons/validate",
      { method: "POST", body: JSON.stringify({ code }) }
    ),
  apply: (code: string) =>
    request<{ applied: boolean; coupon_code: string; discount_amount: number; cart: Cart }>(
      "/api/coupons/apply",
      { method: "POST", body: JSON.stringify({ code }) }
    ),
  remove: () =>
    request<{ removed: boolean; cart: Cart }>("/api/coupons/remove", { method: "DELETE" }),
};

export const loyaltyApi = {
  balance: () => request<import("@/types").LoyaltyBalance>("/api/loyalty/balance"),
  transactions: (limit = 30) =>
    request<{ transactions: import("@/types").LoyaltyTransaction[] }>(
      `/api/loyalty/transactions?limit=${limit}`
    ),
  redeem: (points: number) =>
    request<{ redeemed_points: number; loyalty_discount: number; cart: Cart }>(
      "/api/loyalty/redeem",
      { method: "POST", body: JSON.stringify({ points }) }
    ),
};

export const adminCouponsApi = {
  list: () => request<{ coupons: import("@/types").Coupon[] }>("/api/admin/coupons"),
  create: (data: Record<string, unknown>) =>
    request<import("@/types").Coupon>("/api/admin/coupons", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  update: (couponId: string, data: Record<string, unknown>) =>
    request<import("@/types").Coupon>(`/api/admin/coupons/${encodeURIComponent(couponId)}`, {
      method: "PUT",
      body: JSON.stringify(data),
    }),
};

export const reorderApi = {
  history: (opts?: { status?: "all" | "active" | "completed" | "cancelled"; q?: string }) => {
    const qs = new URLSearchParams();
    if (opts?.status) qs.set("status", opts.status);
    if (opts?.q) qs.set("q", opts.q);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return request<{ orders: any[]; total: number }>(`/api/orders/history${suffix}`);
  },
  reorder: (orderId: string, dryRun = false, replaceCart = true) =>
    request<{
      order_id: string;
      restaurant_id: string;
      restaurant_name: string;
      restaurant_open: boolean;
      eligible_items: { dish_id: string; dish_name: string; quantity: number; original_price: number; current_price: number; price_changed: boolean; dish_image_url?: string | null }[];
      blocked_items: { dish_id?: string; dish_name?: string; quantity?: number; safety_status?: string; reason: string }[];
      price_changed: boolean;
      added_to_cart: boolean;
      alternatives: { dish_id: string; dish_name: string; price: number; veg_type: string; dish_image_url?: string | null }[];
      cart?: Cart;
    }>(`/api/orders/${encodeURIComponent(orderId)}/reorder`, {
      method: "POST",
      body: JSON.stringify({ dry_run: dryRun, replace_cart: replaceCart }),
    }),
  orderAgain: () =>
    request<{
      has_history: boolean;
      frequently_ordered_dishes: any[];
      favourite_restaurants: any[];
      recent_orders: any[];
    }>("/api/recommendations/order-again"),
};

export const favouritesApi = {
  listRestaurants: () => request<{ restaurants: any[] }>("/api/favourites/restaurants"),
  addRestaurant: (restaurantId: string) =>
    request(`/api/favourites/restaurants/${encodeURIComponent(restaurantId)}`, { method: "POST" }),
  removeRestaurant: (restaurantId: string) =>
    request(`/api/favourites/restaurants/${encodeURIComponent(restaurantId)}`, { method: "DELETE" }),
  listDishes: () => request<{ dishes: any[] }>("/api/favourites/dishes"),
  addDish: (dishId: string) =>
    request(`/api/favourites/dishes/${encodeURIComponent(dishId)}`, { method: "POST" }),
  removeDish: (dishId: string) =>
    request(`/api/favourites/dishes/${encodeURIComponent(dishId)}`, { method: "DELETE" }),
};

export const supportApi = {
  faqs: (q?: string) => {
    const qs = q ? `?q=${encodeURIComponent(q)}` : "";
    return request<{ faqs: { faq_id: string; question: string; answer: string; category: string }[] }>(
      `/api/support/faqs${qs}`
    );
  },
  listTickets: () =>
    request<{ tickets: any[] }>("/api/support/tickets"),
  getTicket: (ticketId: string) =>
    request<any>(`/api/support/tickets/${encodeURIComponent(ticketId)}`),
  createTicket: (data: { order_id?: string; category: string; description: string; preferred_resolution?: string }) =>
    request<any>("/api/support/tickets", { method: "POST", body: JSON.stringify(data) }),
  replyTicket: (ticketId: string, message: string) =>
    request<any>(`/api/support/tickets/${encodeURIComponent(ticketId)}/messages`, {
      method: "POST",
      body: JSON.stringify({ message }),
    }),
};

export const refundsApi = {
  list: () => request<{ refunds: any[] }>("/api/refunds"),
  create: (data: { order_id: string; refund_amount?: number; refund_reason: string; description?: string }) =>
    request<any>("/api/refunds", { method: "POST", body: JSON.stringify(data) }),
};

export async function streamChat(
  payload: { conversation_id?: string | null; message: string; high_value_acknowledged?: boolean },
  handlers: StreamHandlers,
  signal?: AbortSignal
): Promise<void> {
  const token = getStoredToken();
  const res = await fetch(`${API_BASE}/api/chat/stream`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(payload),
    signal,
  });

  if (!res.ok) {
    let errText = `Stream error (${res.status})`;
    try {
      const data = await res.json();
      errText = data.detail || errText;
    } catch {
      // ignore
    }
    handlers.onError?.({ message: errText });
    return;
  }

  const reader = res.body?.getReader();
  if (!reader) return;

  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const chunks = buffer.split(/\r?\n\r?\n/);
    buffer = chunks.pop() || "";

    for (const chunk of chunks) {
      const lines = chunk.split(/\r?\n/);
      let eventName = "message";
      let dataStr = "";
      for (const line of lines) {
        if (line.startsWith("event:")) eventName = line.slice(6).trim();
        else if (line.startsWith("data:")) dataStr += line.slice(5).trim();
      }
      if (!dataStr) continue;
      let parsed: Record<string, unknown> = {};
      try {
        parsed = JSON.parse(dataStr);
      } catch {
        continue;
      }

      if (eventName === "conversation") handlers.onConversation?.(parsed as never);
      else if (eventName === "status") handlers.onStatus?.(parsed as never);
      else if (eventName === "recommendations") handlers.onRecommendations?.(parsed as never);
      else if (eventName === "tool_start") handlers.onToolStart?.(parsed as never);
      else if (eventName === "tool_end") handlers.onToolEnd?.(parsed as never);
      else if (eventName === "token") handlers.onToken?.(parsed as never);
      else if (eventName === "done") handlers.onDone?.(parsed as never);
      else if (eventName === "error") handlers.onError?.(parsed as never);
    }
  }
}
