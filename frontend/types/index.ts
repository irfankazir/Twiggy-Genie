export interface UserProfile {
  user_id: string;
  email: string;
  full_name: string;
  address: string;
  city: string;
  lat: number;
  lng: number;
  diet: "veg" | "jain" | "eggetarian" | "nonveg" | string;
  allergens: string[];
  default_budget: number;
  created_at: string;
}

export interface Dish {
  id: string;
  restaurant_id: string;
  restaurant_name?: string;
  name: string;
  veg_type: "veg" | "egg" | "nonveg" | string;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
  eta_minutes?: number;
  diet_compatible?: boolean;
  allergen_safe?: boolean;
  safety_note?: string;
  dish_image_url?: string | null;
  image_match_type?: "exact" | "none" | string;
}

export interface Restaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  description_flagged: boolean;
  safety_notice?: string | null;
  lat: number;
  lng: number;
  rating: number;
  review_count?: number;
  customer_rating?: number | null;
  open_hours: string;
  is_open: boolean;
  price_band: number;
  distance_km?: number | null;
  travel_minutes?: number | null;
  eta_minutes?: number | null;
  matching_dish_count?: number | null;
  min_safe_dish_price?: number | null;
  sample_dishes: Dish[];
  restaurant_image_url?: string | null;
  image_match_type?: "exact" | "none" | string;
}

export interface MenuResponse {
  restaurant: Restaurant;
  dishes: Dish[];
  filtered_out_count: number;
  user_diet: string;
  user_allergens: string[];
}

export interface CartItem {
  dish_id: string;
  dish_name: string;
  veg_type: string;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  quantity: number;
  unit_price: number;
  line_total: number;
  prep_minutes: number;
  dish_image_url?: string | null;
}

export interface Cart {
  restaurant_id: string | null;
  restaurant_name: string | null;
  restaurant_is_open: boolean | null;
  cuisine: string | null;
  items: CartItem[];
  item_count: number;
  subtotal: number;
  delivery_fee: number;
  platform_fee: number;
  taxes: number;
  coupon_code?: string | null;
  coupon_discount?: number;
  loyalty_points_redeemed?: number;
  loyalty_discount?: number;
  total: number;
  eta_minutes: number | null;
  distance_km: number | null;
  requires_high_value_ack: boolean;
  validation_ok: boolean;
  validation_messages: string[];
  active_confirmation_id: string | null;
}

export interface OrderPreview {
  confirmation_id: string;
  expires_at: string;
  expires_in_seconds: number;
  restaurant_id: string;
  restaurant_name: string;
  delivery_address: string;
  delivery_instructions: string;
  items: CartItem[];
  subtotal: number;
  delivery_fee: number;
  platform_fee: number;
  taxes: number;
  coupon_code?: string | null;
  coupon_discount?: number;
  loyalty_points_redeemed?: number;
  loyalty_discount?: number;
  total: number;
  eta_minutes: number;
  distance_km?: number | null;
  requires_high_value_ack: boolean;
  high_value_warning?: string | null;
  safety_checks: {
    diet: string;
    diet_verified: boolean;
    allergens_checked: string[];
    allergens_verified: boolean;
    restaurant_open: boolean;
    within_default_budget: boolean;
    default_budget: number;
  };
}

export interface OrderItem {
  dish_id: string;
  dish_name: string;
  veg_type: string;
  jain_friendly: boolean;
  quantity: number;
  unit_price: number;
  line_total: number;
}

export interface OrderStatusHistory {
  status: string;
  note: string;
  timestamp: string;
}

export interface Order {
  order_id: string;
  restaurant_id: string;
  restaurant_name: string;
  status: string;
  delivery_address: string;
  delivery_instructions: string;
  items: OrderItem[];
  subtotal: number;
  delivery_fee: number;
  platform_fee: number;
  taxes: number;
  coupon_code?: string | null;
  coupon_discount?: number;
  loyalty_points_redeemed?: number;
  loyalty_discount?: number;
  total: number;
  eta_minutes: number;
  high_value_acknowledged: boolean;
  created_at: string;
  updated_at: string;
  status_history: OrderStatusHistory[];
}

export interface ToolTrace {
  tool: string;
  input: Record<string, unknown>;
  output_summary: string;
  status: "running" | "ok" | "error" | string;
  latency_ms?: number;
}

export interface ConversationSummary {
  id: string;
  title: string;
  created_at: string;
  updated_at: string;
  message_count: number;
}

export interface ChatMessage {
  id: string;
  conversation_id: string;
  role: "user" | "assistant" | "system" | "event" | string;
  content: string;
  tool_traces: ToolTrace[];
  metadata_json: {
    recommendations?: Dish[];
    order_preview?: OrderPreview | null;
    placed_order?: Order | null;
    error_code?: string;
    [key: string]: unknown;
  };
  created_at: string;
}

export interface AppNotification {
  notification_id: string;
  user_id: string;
  order_id: string | null;
  restaurant_name: string | null;
  order_status: string | null;
  notification_type:
    | "order_placed"
    | "order_accepted"
    | "order_preparing"
    | "order_out_for_delivery"
    | "order_delivered"
    | "order_cancelled"
    | "payment_success"
    | "payment_failed"
    | "refund_initiated"
    | "refund_completed"
    | "order_update"
    | "promo"
    | string;
  title: string;
  message: string;
  is_read: boolean;
  created_at: string;
}

export interface NotificationPreferences {
  order_notifications: boolean;
  payment_notifications: boolean;
  promo_notifications: boolean;
  in_app_enabled: boolean;
  email_enabled: boolean;
  email_configured: boolean;
  updated_at?: string;
}

export interface RatingDistributionItem {
  star: number;
  count: number;
  percentage: number;
}

export interface RatingSummary {
  restaurant_id: string;
  restaurant_name: string;
  average_rating: number | null;
  dataset_rating: number;
  total_reviews: number;
  verified_reviews: number;
  has_customer_reviews: boolean;
  low_sample_warning: boolean;
  food_quality_avg: number | null;
  delivery_avg: number | null;
  service_avg: number | null;
  distribution: RatingDistributionItem[];
}

export interface RestaurantReview {
  review_id: string;
  restaurant_id: string;
  order_id: string | null;
  author_name: string;
  rating: number;
  food_quality_rating: number | null;
  delivery_rating: number | null;
  service_rating: number | null;
  review_text: string;
  is_verified_order: boolean;
  helpful_count: number;
  voted_helpful_by_me: boolean;
  is_mine: boolean;
  created_at: string;
  updated_at: string;
}

export interface ReviewEligibility {
  eligible: boolean;
  eligible_orders: { order_id: string; delivered_at: string; total: number }[];
}

export interface Coupon {
  coupon_id: string;
  code: string;
  description: string;
  discount_type: "percentage" | "fixed" | "free_delivery" | "first_order" | string;
  discount_value: number;
  minimum_order_amount: number;
  maximum_discount: number | null;
  usage_limit: number | null;
  per_user_limit: number;
  applicable_restaurant_ids: string[];
  applicable_cuisines: string[];
  start_date: string;
  expiry_date: string;
  is_active: boolean;
  total_used?: number;
  total_discount_granted?: number;
}

export interface LoyaltyBalance {
  account_id: string;
  points_balance: number;
  total_points_earned: number;
  total_points_redeemed: number;
  earn_rule: string;
  redeem_rule: string;
  redeem_points_block: number;
  redeem_value_inr: number;
  redeemable_discount_inr: number;
  next_milestone_points: number;
  progress_to_next_pct: number;
  points_needed_for_next: number;
}

export interface LoyaltyTransaction {
  transaction_id: string;
  order_id: string | null;
  transaction_type: "earn" | "redeem" | "refund_reversal" | "cancel_restore" | string;
  points: number;
  description: string;
  created_at: string;
}
