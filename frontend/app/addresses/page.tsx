"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { MapPin, Search, Star, Trash2 } from "lucide-react";
import { Navbar } from "@/components/Navbar";
import { useApp } from "@/components/AppProvider";
import { api } from "@/lib/api";

interface SavedAddr {
  id: string;
  label: string;
  address_line: string;
  city: string;
  lat: number;
  lng: number;
  is_default: boolean;
}

export default function AddressesPage() {
  const { user, loadingAuth, refreshUser, showToast } = useApp();
  const [addresses, setAddresses] = useState<SavedAddr[]>([]);
  const [query, setQuery] = useState("");
  const [label, setLabel] = useState("Home");
  const [results, setResults] = useState<{ display_name: string; lat: number; lng: number; city: string }[]>([]);
  const [searching, setSearching] = useState(false);

  const load = useCallback(async () => {
    if (!user) return;
    const data = await api.listAddresses();
    setAddresses(data);
  }, [user]);

  useEffect(() => {
    load();
  }, [load]);

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (query.trim().length < 3) return;
    setSearching(true);
    try {
      const res = await api.geocodeAddress(query.trim(), user?.city);
      setResults(res.results || []);
      if (!res.ok && res.message) showToast(res.message, "error");
    } finally {
      setSearching(false);
    }
  };

  const handleSave = async (item: { display_name: string; lat: number; lng: number; city: string }) => {
    await api.createAddress({
      label,
      address_line: item.display_name,
      city: item.city || user?.city || "Bengaluru",
      lat: item.lat,
      lng: item.lng,
      is_default: true,
    });
    setQuery("");
    setResults([]);
    await load();
    await refreshUser();
    showToast("Address saved and set as default!", "success");
  };

  const handleSetDefault = async (id: string) => {
    await api.setDefaultAddress(id);
    await load();
    await refreshUser();
    showToast("Default delivery address updated.", "success");
  };

  const handleDelete = async (id: string) => {
    await api.deleteAddress(id);
    await load();
    showToast("Address removed.", "info");
  };

  if (loadingAuth) {
    return (
      <div className="min-h-screen bg-cream">
        <Navbar />
        <div className="py-20 text-center text-sm text-ink-muted">Loading addresses...</div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-cream">
      <Navbar />
      <main className="mx-auto max-w-4xl px-4 py-8 sm:px-6 lg:px-8">
        <h1 className="text-3xl font-bold tracking-tight text-ink">Saved Addresses</h1>
        <p className="mt-1 text-sm text-ink-muted">
          Search verified OpenStreetMap addresses and save them to your account.
        </p>

        {!user ? (
          <div className="mt-8 rounded-3xl border border-line bg-white p-10 text-center">
            <Link href="/auth" className="rounded-full bg-brand px-6 py-2.5 text-sm font-semibold text-white">
              Sign in
            </Link>
          </div>
        ) : (
          <>
            <form onSubmit={handleSearch} className="mt-6 rounded-3xl border border-line bg-white p-6 shadow-soft">
              <div className="flex flex-wrap gap-2">
                {["Home", "Work", "Other"].map((l) => (
                  <button
                    key={l}
                    type="button"
                    onClick={() => setLabel(l)}
                    className={`rounded-full px-3.5 py-1 text-xs font-semibold border transition ${
                      label === l ? "border-brand bg-brand text-white" : "border-line bg-cream text-ink-muted"
                    }`}
                  >
                    {l}
                  </button>
                ))}
              </div>
              <div className="mt-3 flex gap-2">
                <div className="relative flex-1">
                  <Search className="absolute left-3.5 top-3 h-4 w-4 text-ink-muted" />
                  <input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search street, area, landmark..."
                    className="w-full rounded-xl border border-line bg-cream/40 py-2.5 pl-10 pr-3 text-sm outline-none focus:border-brand focus:bg-white"
                  />
                </div>
                <button
                  type="submit"
                  disabled={searching}
                  className="rounded-xl bg-brand px-5 py-2.5 text-sm font-semibold text-white hover:bg-brand-dark disabled:opacity-60"
                >
                  {searching ? "Searching..." : "Search"}
                </button>
              </div>

              {results.length > 0 && (
                <div className="mt-3 divide-y divide-line rounded-2xl border border-line bg-cream/30">
                  {results.map((r, i) => (
                    <button
                      key={i}
                      type="button"
                      onClick={() => handleSave(r)}
                      className="flex w-full items-start justify-between gap-3 px-4 py-3 text-left text-xs transition hover:bg-white"
                    >
                      <span>
                        <strong className="text-ink">{r.display_name}</strong>
                        <span className="mt-0.5 block font-mono text-[10px] text-ink-muted">
                          {r.lat.toFixed(5)}, {r.lng.toFixed(5)}
                        </span>
                      </span>
                      <span className="shrink-0 rounded-full bg-brand-accent-soft px-3 py-1 font-semibold text-brand">
                        Save
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </form>

            <div className="mt-6 space-y-3">
              {addresses.length === 0 ? (
                <div className="rounded-3xl border border-line bg-white p-10 text-center text-sm text-ink-muted">
                  No saved addresses yet. Use the search box above to add one.
                </div>
              ) : (
                addresses.map((a) => (
                  <div
                    key={a.id}
                    className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-line bg-white p-5 shadow-soft"
                  >
                    <div className="flex items-start gap-3">
                      <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-accent-soft text-brand">
                        <MapPin className="h-4 w-4" />
                      </span>
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-bold text-ink">{a.label}</span>
                          {a.is_default && (
                            <span className="rounded-full bg-brand px-2 py-0.5 text-[10px] font-bold text-brand-accent">
                              Default
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 text-xs text-ink-muted">{a.address_line}</p>
                        <p className="mt-0.5 font-mono text-[10px] text-ink-muted">
                          {a.city} · {a.lat.toFixed(5)}, {a.lng.toFixed(5)}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      {!a.is_default && (
                        <button
                          onClick={() => handleSetDefault(a.id)}
                          className="inline-flex items-center gap-1 rounded-full border border-line bg-cream px-3 py-1.5 text-xs font-semibold text-ink hover:border-brand/40"
                        >
                          <Star className="h-3 w-3" />
                          Set default
                        </button>
                      )}
                      <button
                        onClick={() => handleDelete(a.id)}
                        className="flex h-8 w-8 items-center justify-center rounded-full border border-line text-ink-muted hover:border-red-200 hover:text-red-600"
                        title="Delete"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </>
        )}
      </main>
    </div>
  );
}
