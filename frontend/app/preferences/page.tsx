"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Plus,
  ShieldAlert,
  ShieldCheck,
  X,
  XCircle,
} from "lucide-react";
import { Navbar } from "@/components/Navbar";
import { useApp } from "@/components/AppProvider";
import { api } from "@/lib/api";
import { cn, formatINR } from "@/lib/utils";

const DIETS = [
  { id: "veg", label: "Vegetarian", desc: "Plant-based & dairy; no meat, fish, or eggs" },
  { id: "jain", label: "Jain", desc: "Strictly dishes explicitly marked Jain-friendly" },
  { id: "vegan", label: "Vegan", desc: "Strictly plant-based; no dairy, eggs, or meat" },
  { id: "eggetarian", label: "Eggetarian", desc: "Vegetarian dishes plus egg-based options" },
  { id: "nonveg", label: "Non-Vegetarian", desc: "All cuisines, subject to allergen safety" },
];

const CORE_ALLERGENS = [
  { id: "peanut", label: "Peanuts" },
  { id: "tree_nut", label: "Tree nuts" },
  { id: "dairy", label: "Dairy" },
  { id: "gluten", label: "Gluten" },
  { id: "soy", label: "Soy" },
  { id: "egg", label: "Eggs" },
  { id: "shellfish", label: "Shellfish" },
  { id: "fish", label: "Fish" },
  { id: "sesame", label: "Sesame" },
  { id: "mustard", label: "Mustard" },
];

export default function PreferencesPage() {
  const { user, loadingAuth, refreshUser, showToast } = useApp();

  const [diet, setDiet] = useState("veg");
  const [allergens, setAllergens] = useState<string[]>([]);
  const [otherAllergens, setOtherAllergens] = useState<string[]>([]);
  const [customInput, setCustomInput] = useState("");
  const [notes, setNotes] = useState("");
  const [budget, setBudget] = useState(500);
  const [saving, setSaving] = useState(false);

  // Dish safety validator
  const [dishIdInput, setDishIdInput] = useState("D0001");
  const [validationResult, setValidationResult] = useState<{
    dish_id: string;
    dish_name?: string;
    restaurant_name?: string;
    status: "SAFE" | "UNSAFE" | "UNKNOWN";
    diet_message?: string;
    allergen_message?: string;
    metadata_note?: string;
  } | null>(null);
  const [alternatives, setAlternatives] = useState<
    { id: string; name: string; restaurant_name: string; price: number; rating: number }[]
  >([]);
  const [validating, setValidating] = useState(false);

  useEffect(() => {
    if (!user) return;
    api
      .getPreferences()
      .then((p) => {
        setDiet(p.diet);
        setAllergens(p.allergens || []);
        setOtherAllergens(p.other_allergens || []);
        setNotes(p.dietary_notes || "");
        setBudget(p.default_budget || 500);
      })
      .catch(() => {});
  }, [user]);

  const toggleAllergen = (id: string) => {
    setAllergens((prev) =>
      prev.includes(id) ? prev.filter((a) => a !== id) : [...prev, id]
    );
  };

  const addCustomAllergen = () => {
    const val = customInput.trim().toLowerCase().replace(/\s+/g, "_");
    if (!val) return;
    if (!otherAllergens.includes(val)) {
      setOtherAllergens((prev) => [...prev, val]);
    }
    setCustomInput("");
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api.updatePreferences({
        diet,
        allergens,
        other_allergens: otherAllergens,
        dietary_notes: notes,
        default_budget: budget,
      });
      await refreshUser();
      showToast("Food preferences saved! Active safety guardrails updated.", "success");
    } catch (err: unknown) {
      const e2 = err as { message?: string };
      showToast(e2.message || "Could not save preferences.", "error");
    } finally {
      setSaving(false);
    }
  };

  const handleValidateDish = async (e: React.FormEvent) => {
    e.preventDefault();
    const id = dishIdInput.trim().toUpperCase();
    if (!id) return;
    setValidating(true);
    setAlternatives([]);
    try {
      const res = await api.validateFoodSafety([id]);
      const r0 = res.results[0];
      setValidationResult(r0);
      if (r0.status !== "SAFE" && r0.found) {
        const alt = await api.getSafeAlternatives(id);
        setAlternatives(alt.alternatives || []);
      }
    } catch (err: unknown) {
      const e2 = err as { message?: string };
      showToast(e2.message || "Validation failed.", "error");
    } finally {
      setValidating(false);
    }
  };

  if (loadingAuth) {
    return (
      <div className="min-h-screen bg-cream">
        <Navbar />
        <div className="py-20 text-center text-sm text-ink-muted">Loading preferences...</div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-cream">
      <Navbar />
      <main className="mx-auto max-w-5xl px-4 py-8 sm:px-6 lg:px-8">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-brand">
            Backend-enforced food safety
          </p>
          <h1 className="mt-1 text-3xl font-bold tracking-tight text-ink">
            My Food Preferences & Safety
          </h1>
          <p className="mt-1 text-sm text-ink-muted">
            Applied automatically across discovery, recommendations, Genie chat, cart, and checkout.
          </p>
        </div>

        {!user ? (
          <div className="mt-8 rounded-3xl border border-line bg-white p-10 text-center shadow-soft">
            <p className="text-sm text-ink-muted">Sign in to manage your dietary & allergen profile.</p>
            <Link href="/auth" className="mt-4 inline-flex rounded-full bg-brand px-6 py-2.5 text-sm font-semibold text-white">
              Sign in / Sign up
            </Link>
          </div>
        ) : (
          <div className="mt-7 grid grid-cols-1 gap-6 lg:grid-cols-12">
            <form onSubmit={handleSave} className="space-y-6 lg:col-span-8">
              {/* Dietary Profile */}
              <section className="rounded-3xl border border-line bg-white p-6 shadow-soft">
                <h2 className="text-base font-bold text-ink">1. Dietary Profile</h2>
                <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {DIETS.map((d) => {
                    const active = diet === d.id;
                    return (
                      <button
                        key={d.id}
                        type="button"
                        onClick={() => setDiet(d.id)}
                        className={cn(
                          "rounded-2xl border p-3.5 text-left transition",
                          active
                            ? "border-brand bg-brand-accent-soft/70"
                            : "border-line bg-cream/40 hover:border-brand/35"
                        )}
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-sm font-bold text-ink">{d.label}</span>
                          {active && <Check className="h-4 w-4 text-brand" />}
                        </div>
                        <p className="mt-0.5 text-xs text-ink-muted">{d.desc}</p>
                      </button>
                    );
                  })}
                </div>
              </section>

              {/* Allergen Management */}
              <section className="rounded-3xl border border-line bg-white p-6 shadow-soft">
                <h2 className="text-base font-bold text-ink">2. Allergen Restrictions</h2>
                <p className="mt-0.5 text-xs text-ink-muted">
                  Select every allergen that must be strictly blocked on the backend.
                </p>
                <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-5">
                  {CORE_ALLERGENS.map((a) => {
                    const active = allergens.includes(a.id);
                    return (
                      <button
                        key={a.id}
                        type="button"
                        onClick={() => toggleAllergen(a.id)}
                        className={cn(
                          "rounded-2xl border px-3 py-2.5 text-xs font-semibold transition",
                          active
                            ? "border-red-300 bg-red-50 text-red-800 shadow-sm"
                            : "border-line bg-cream/40 text-ink hover:border-brand/35"
                        )}
                      >
                        {active ? `No ${a.label}` : a.label}
                      </button>
                    );
                  })}
                </div>

                {/* Other Allergens */}
                <div className="mt-5">
                  <label className="text-xs font-semibold text-ink">
                    Other allergens / custom restrictions
                  </label>
                  <div className="mt-1.5 flex gap-2">
                    <input
                      value={customInput}
                      onChange={(e) => setCustomInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          addCustomAllergen();
                        }
                      }}
                      placeholder="e.g., kiwi, celery, msg..."
                      className="flex-1 rounded-xl border border-line bg-cream/40 px-3.5 py-2 text-xs outline-none focus:border-brand focus:bg-white"
                    />
                    <button
                      type="button"
                      onClick={addCustomAllergen}
                      className="inline-flex items-center gap-1 rounded-xl border border-brand/25 bg-white px-3.5 py-2 text-xs font-semibold text-brand hover:bg-brand-accent-soft"
                    >
                      <Plus className="h-3.5 w-3.5" /> Add
                    </button>
                  </div>
                  {otherAllergens.length > 0 && (
                    <div className="mt-2.5 flex flex-wrap gap-2">
                      {otherAllergens.map((oa) => (
                        <span
                          key={oa}
                          className="inline-flex items-center gap-1.5 rounded-full border border-amber-300 bg-amber-50 px-3 py-1 text-xs font-medium text-amber-900"
                        >
                          {oa}
                          <button
                            type="button"
                            onClick={() => setOtherAllergens((p) => p.filter((x) => x !== oa))}
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                  {otherAllergens.length > 0 && (
                    <p className="mt-2 flex items-center gap-1.5 text-[11px] text-amber-800">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                      Custom restrictions not present in dataset tags mark dishes as UNKNOWN (requiring restaurant confirmation).
                    </p>
                  )}
                </div>

                {/* Budget & Notes */}
                <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-3">
                  <div>
                    <label className="text-xs font-semibold text-ink">Default budget (₹)</label>
                    <input
                      type="number"
                      min={100}
                      max={50000}
                      value={budget}
                      onChange={(e) => setBudget(Number(e.target.value) || 500)}
                      className="mt-1.5 w-full rounded-xl border border-line bg-cream/40 px-3.5 py-2 text-sm outline-none focus:border-brand focus:bg-white"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="text-xs font-semibold text-ink">Additional notes</label>
                    <input
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      placeholder="e.g., avoid cross-contact with peanuts"
                      className="mt-1.5 w-full rounded-xl border border-line bg-cream/40 px-3.5 py-2 text-sm outline-none focus:border-brand focus:bg-white"
                    />
                  </div>
                </div>
              </section>

              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-2 rounded-full bg-brand px-7 py-3 text-sm font-semibold text-white shadow-soft transition hover:bg-brand-dark disabled:opacity-60"
              >
                <ShieldCheck className="h-4 w-4 text-brand-accent" />
                {saving ? "Saving preferences..." : "Save Preferences & Safety Profile"}
              </button>
            </form>

            {/* Right Column: Summary & Live Dish Safety Checker */}
            <aside className="space-y-6 lg:col-span-4">
              <div className="rounded-3xl border border-line bg-white p-5 shadow-soft">
                <h3 className="text-sm font-bold text-ink">Active Summary</h3>
                <div className="mt-3 space-y-2 text-xs">
                  <div className="flex justify-between">
                    <span className="text-ink-muted">Dietary profile</span>
                    <span className="font-bold uppercase text-brand">{diet}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-ink-muted">Budget</span>
                    <span className="font-bold text-ink">{formatINR(budget)}</span>
                  </div>
                  <div className="pt-1">
                    <span className="text-ink-muted">Blocked allergens</span>
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {allergens.length === 0 && otherAllergens.length === 0 ? (
                        <span className="text-ink-muted">None declared</span>
                      ) : (
                        [...allergens, ...otherAllergens].map((a) => (
                          <span
                            key={a}
                            className="rounded-full bg-red-50 px-2 py-0.5 text-[10px] font-semibold text-red-800 border border-red-200"
                          >
                            No {a}
                          </span>
                        ))
                      )}
                    </div>
                  </div>
                </div>
              </div>

              {/* Live Dish Safety Validator */}
              <form
                onSubmit={handleValidateDish}
                className="rounded-3xl border border-line bg-white p-5 shadow-soft"
              >
                <h3 className="text-sm font-bold text-ink">Dish Safety Validator</h3>
                <p className="mt-0.5 text-[11px] text-ink-muted">
                  Check any dish ID (e.g., <code>D0001</code>) against your active profile.
                </p>
                <div className="mt-3 flex gap-2">
                  <input
                    value={dishIdInput}
                    onChange={(e) => setDishIdInput(e.target.value)}
                    placeholder="D0001"
                    className="flex-1 rounded-xl border border-line bg-cream/40 px-3 py-2 font-mono text-xs uppercase outline-none focus:border-brand"
                  />
                  <button
                    type="submit"
                    disabled={validating}
                    className="rounded-xl bg-brand px-4 py-2 text-xs font-semibold text-white hover:bg-brand-dark disabled:opacity-60"
                  >
                    {validating ? "..." : "Check"}
                  </button>
                </div>

                {validationResult && (
                  <div
                    className={cn(
                      "mt-3 rounded-2xl border p-3 text-xs",
                      validationResult.status === "SAFE"
                        ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                        : validationResult.status === "UNSAFE"
                        ? "border-red-200 bg-red-50 text-red-900"
                        : "border-amber-200 bg-amber-50 text-amber-950"
                    )}
                  >
                    <div className="flex items-center gap-1.5 font-bold">
                      {validationResult.status === "SAFE" ? (
                        <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                      ) : validationResult.status === "UNSAFE" ? (
                        <XCircle className="h-4 w-4 text-red-600" />
                      ) : (
                        <ShieldAlert className="h-4 w-4 text-amber-600" />
                      )}
                      {validationResult.status}
                    </div>
                    {validationResult.dish_name && (
                      <p className="mt-1 font-semibold">{validationResult.dish_name}</p>
                    )}
                    <p className="mt-1">{validationResult.diet_message}</p>
                    <p className="mt-0.5">{validationResult.allergen_message}</p>
                  </div>
                )}

                {alternatives.length > 0 && (
                  <div className="mt-3 border-t border-line pt-3">
                    <p className="text-[11px] font-bold text-ink">Verified SAFE alternatives:</p>
                    <div className="mt-2 space-y-1.5">
                      {alternatives.slice(0, 3).map((alt) => (
                        <Link
                          key={alt.id}
                          href={`/restaurants?id=${alt.id}`}
                          className="flex items-center justify-between rounded-xl border border-line bg-cream/50 px-2.5 py-1.5 text-[11px] hover:border-brand/35"
                        >
                          <span className="truncate font-medium text-ink">{alt.name}</span>
                          <span className="shrink-0 font-bold text-brand">{formatINR(alt.price)}</span>
                        </Link>
                      ))}
                    </div>
                  </div>
                )}
              </form>
            </aside>
          </div>
        )}
      </main>
    </div>
  );
}
