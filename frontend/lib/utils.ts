import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatINR(amount: number): string {
  const num = Number.isFinite(amount) ? amount : 0;
  return `₹${Math.round(num).toLocaleString("en-IN")}`;
}

export function getCuisineImage(cuisine?: string | null): string {
  const key = (cuisine || "").toLowerCase();
  if (key.includes("north")) return "/images/cuisine-north-indian.jpg";
  if (key.includes("south")) return "/images/cuisine-south-indian.jpg";
  if (key.includes("biryani")) return "/images/cuisine-biryani.jpg";
  if (key.includes("street") || key.includes("chaat")) return "/images/cuisine-street-food.jpg";
  if (key.includes("dessert") || key.includes("sweet")) return "/images/cuisine-desserts.jpg";
  if (key.includes("healthy") || key.includes("salad")) return "/images/cuisine-healthy.jpg";
  if (key.includes("chinese")) return "/images/cuisine-street-food.jpg";
  if (key.includes("seafood")) return "/images/cuisine-biryani.jpg";
  return "/images/cuisine-north-indian.jpg";
}

export function getDishImage(name: string, cuisine?: string | null): string {
  const n = name.toLowerCase();
  if (n.includes("dosa") || n.includes("idli") || n.includes("uttapam") || n.includes("vada") || n.includes("pongal"))
    return "/images/cuisine-south-indian.jpg";
  if (n.includes("biryani") || n.includes("pulao") || n.includes("rice") || n.includes("prawn") || n.includes("fish"))
    return "/images/cuisine-biryani.jpg";
  if (n.includes("brownie") || n.includes("jamun") || n.includes("kheer") || n.includes("cake") || n.includes("halwa") || n.includes("ice cream") || n.includes("payasam"))
    return "/images/cuisine-desserts.jpg";
  if (n.includes("salad") || n.includes("quinoa") || n.includes("bowl") || n.includes("sprout") || n.includes("soup"))
    return "/images/cuisine-healthy.jpg";
  if (n.includes("puri") || n.includes("chaat") || n.includes("roll") || n.includes("samosa") || n.includes("pav") || n.includes("noodle") || n.includes("manchurian") || n.includes("momos"))
    return "/images/cuisine-street-food.jpg";
  if (cuisine) return getCuisineImage(cuisine);
  return "/images/cuisine-north-indian.jpg";
}

export const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"] as const;

export const CUISINES = [
  "North Indian",
  "South Indian",
  "Biryani",
  "Chinese",
  "Street Food",
  "Healthy",
  "Desserts",
  "Seafood",
] as const;

export const ALLERGENS = [
  { id: "peanut", label: "Peanuts" },
  { id: "dairy", label: "Dairy" },
  { id: "gluten", label: "Gluten" },
  { id: "soy", label: "Soy" },
  { id: "egg", label: "Egg" },
  { id: "shellfish", label: "Shellfish" },
  { id: "tree_nut", label: "Tree Nuts" },
] as const;

export const DIETS = [
  { id: "veg", label: "Vegetarian", desc: "Strictly plant-based & dairy" },
  { id: "jain", label: "Jain", desc: "Jain-friendly dishes only" },
  { id: "eggetarian", label: "Eggetarian", desc: "Vegetarian + egg dishes" },
  { id: "nonveg", label: "Non-veg", desc: "All cuisines, allergen-safe" },
] as const;

export const TOOL_LABELS: Record<string, string> = {
  search_restaurants: "Searching restaurants",
  get_menu: "Checking menu & safety",
  add_to_cart: "Adding to cart",
  view_cart: "Checking cart",
  preview_order: "Generating order preview",
  place_order: "Placing confirmed order",
  track_order: "Tracking order status",
  cancel_order: "Cancelling order",
};
