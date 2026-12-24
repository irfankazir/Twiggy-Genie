"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ShieldCheck, Sparkles, Check } from "lucide-react";
import { Navbar } from "@/components/Navbar";
import { api } from "@/lib/api";
import { useApp } from "@/components/AppProvider";
import { ALLERGENS, CITIES, DIETS, cn } from "@/lib/utils";

export default function AuthPage() {
  const router = useRouter();
  const { setSession, showToast } = useApp();
  const [mode, setMode] = useState<"login" | "register">("register");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fullName, setFullName] = useState("");
  const [city, setCity] = useState<string>("Bengaluru");
  const [address, setAddress] = useState("Indiranagar 100 Feet Road, Bengaluru");
  const [diet, setDiet] = useState<string>("veg");
  const [allergens, setAllergens] = useState<string[]>([]);
  const [budget, setBudget] = useState<number>(500);

  const toggleAllergen = (id: string) => {
    setAllergens((prev) =>
      prev.includes(id) ? prev.filter((a) => a !== id) : [...prev, id]
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      if (mode === "login") {
        const res = await api.login(email, password);
        setSession(res.token, res.user);
        showToast(`Welcome back, ${res.user.full_name}!`, "success");
      } else {
        const res = await api.register({
          email,
          password,
          full_name: fullName || "Twiggy Guest",
          city,
          address: address || `City Center, ${city}`,
          diet,
          allergens,
          default_budget: budget,
        });
        setSession(res.token, res.user);
        showToast("Account created! Your safety profile is active.", "success");
      }
      router.push("/chat");
    } catch (err: unknown) {
      const e2 = err as { message?: string };
      setError(e2.message || "Authentication failed.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-cream">
      <Navbar />
      <main className="mx-auto max-w-2xl px-4 py-12 sm:px-6">
        <div className="overflow-hidden rounded-3xl border border-line bg-white shadow-card">
          <div className="bg-brand px-6 py-7 text-white sm:px-8">
            <div className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-[11px] font-semibold text-brand-accent">
              <Sparkles className="h-3.5 w-3.5" />
              Twiggy Genie Profile
            </div>
            <h1 className="mt-3 text-2xl font-bold tracking-tight">
              {mode === "register"
                ? "Set up your safe dining profile"
                : "Welcome back to Twiggy Genie"}
            </h1>
            <p className="mt-1 text-sm text-white/75">
              Your dietary preference and allergens are enforced strictly on the backend for every order.
            </p>
          </div>

          <div className="p-6 sm:p-8">
            <div className="mb-6 grid grid-cols-2 rounded-full border border-line bg-cream p-1">
              <button
                type="button"
                onClick={() => {
                  setMode("register");
                  setError(null);
                }}
                className={cn(
                  "rounded-full py-2 text-xs font-semibold transition",
                  mode === "register" ? "bg-white text-brand shadow-sm" : "text-ink-muted"
                )}
              >
                Create Account
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode("login");
                  setError(null);
                }}
                className={cn(
                  "rounded-full py-2 text-xs font-semibold transition",
                  mode === "login" ? "bg-white text-brand shadow-sm" : "text-ink-muted"
                )}
              >
                Sign In
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-5">
              {mode === "register" && (
                <div>
                  <label className="text-xs font-semibold text-ink">Full name</label>
                  <input
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Priya Sharma"
                    className="mt-1.5 w-full rounded-xl border border-line bg-cream/40 px-3.5 py-2.5 text-sm outline-none transition focus:border-brand focus:bg-white"
                  />
                </div>
              )}

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="text-xs font-semibold text-ink">Email</label>
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                    className="mt-1.5 w-full rounded-xl border border-line bg-cream/40 px-3.5 py-2.5 text-sm outline-none transition focus:border-brand focus:bg-white"
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-ink">Password</label>
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Min. 6 characters"
                    className="mt-1.5 w-full rounded-xl border border-line bg-cream/40 px-3.5 py-2.5 text-sm outline-none transition focus:border-brand focus:bg-white"
                  />
                </div>
              </div>

              {mode === "register" && (
                <>
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <label className="text-xs font-semibold text-ink">City</label>
                      <select
                        value={city}
                        onChange={(e) => setCity(e.target.value)}
                        className="mt-1.5 w-full rounded-xl border border-line bg-cream/40 px-3.5 py-2.5 text-sm outline-none transition focus:border-brand focus:bg-white"
                      >
                        {CITIES.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="text-xs font-semibold text-ink">
                        Default budget (₹{budget})
                      </label>
                      <input
                        type="number"
                        min={100}
                        max={20000}
                        step={50}
                        value={budget}
                        onChange={(e) => setBudget(Number(e.target.value) || 500)}
                        className="mt-1.5 w-full rounded-xl border border-line bg-cream/40 px-3.5 py-2.5 text-sm outline-none transition focus:border-brand focus:bg-white"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="text-xs font-semibold text-ink">Delivery address</label>
                    <input
                      value={address}
                      onChange={(e) => setAddress(e.target.value)}
                      placeholder="Street, area, landmark"
                      className="mt-1.5 w-full rounded-xl border border-line bg-cream/40 px-3.5 py-2.5 text-sm outline-none transition focus:border-brand focus:bg-white"
                    />
                  </div>

                  <div>
                    <label className="text-xs font-semibold text-ink">Dietary preference</label>
                    <div className="mt-2 grid grid-cols-2 gap-2.5">
                      {DIETS.map((d) => (
                        <button
                          key={d.id}
                          type="button"
                          onClick={() => setDiet(d.id)}
                          className={cn(
                            "rounded-2xl border p-3 text-left transition",
                            diet === d.id
                              ? "border-brand bg-brand-accent-soft/70"
                              : "border-line bg-cream/40 hover:border-brand/30"
                          )}
                        >
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-bold text-ink">{d.label}</span>
                            {diet === d.id && <Check className="h-3.5 w-3.5 text-brand" />}
                          </div>
                          <p className="mt-0.5 text-[11px] text-ink-muted">{d.desc}</p>
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <label className="text-xs font-semibold text-ink">
                      Declared allergens (strictly blocked)
                    </label>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {ALLERGENS.map((a) => {
                        const active = allergens.includes(a.id);
                        return (
                          <button
                            key={a.id}
                            type="button"
                            onClick={() => toggleAllergen(a.id)}
                            className={cn(
                              "rounded-full border px-3.5 py-1.5 text-xs font-medium transition",
                              active
                                ? "border-red-300 bg-red-50 text-red-800"
                                : "border-line bg-white text-ink-muted hover:border-brand/40"
                            )}
                          >
                            {active ? `No ${a.label}` : a.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </>
              )}

              {error && (
                <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700">
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={loading}
                className="flex w-full items-center justify-center gap-2 rounded-full bg-brand py-3 text-sm font-semibold text-white shadow-soft transition hover:bg-brand-dark disabled:opacity-60"
              >
                <ShieldCheck className="h-4 w-4 text-brand-accent" />
                {loading
                  ? "Please wait..."
                  : mode === "register"
                  ? "Create Account & Start Chatting"
                  : "Sign In"}
              </button>
            </form>
          </div>
        </div>
      </main>
    </div>
  );
}
