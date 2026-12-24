"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ShieldCheck, Sparkles, AlertCircle } from "lucide-react";
import { API_BASE, setStoredToken } from "@/lib/api";

export default function AdminLoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const loginRes = await fetch(`${API_BASE}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim(), password }),
      });
      if (!loginRes.ok) {
        const d = await loginRes.json().catch(() => ({}));
        setError(d.detail || "Invalid credentials.");
        return;
      }
      const { token } = await loginRes.json();
      const meRes = await fetch(`${API_BASE}/api/admin/me`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!meRes.ok) {
        setError("This account does not have administrator privileges.");
        return;
      }
      setStoredToken(token);
      router.push("/admin");
    } catch {
      setError("Could not reach backend server.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-cream px-4 py-12">
      <div className="w-full max-w-md rounded-3xl border border-line bg-white p-8 shadow-card">
        <div className="flex items-center gap-2.5">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand text-brand-accent">
            <Sparkles className="h-5 w-5" />
          </span>
          <div>
            <p className="text-lg font-bold tracking-tight text-ink">
              twiggy<span className="text-brand">.</span> admin
            </p>
            <p className="text-[11px] font-medium text-ink-muted">Protected Operations Console</p>
          </div>
        </div>

        <h1 className="mt-6 text-2xl font-bold text-ink">Administrator Sign In</h1>
        <p className="mt-1 text-xs text-ink-muted">
          Role-protected access for Super Admin, Admin, Restaurant Manager & Support Staff.
        </p>

        {error && (
          <div className="mt-4 flex items-start gap-2 rounded-2xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <div>
            <label className="text-xs font-semibold text-ink">Admin Email</label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="admin@twiggygenie.com"
              className="mt-1 w-full rounded-xl border border-line bg-cream/40 px-3.5 py-2.5 text-sm outline-none focus:border-brand focus:bg-white"
            />
          </div>
          <div>
            <label className="text-xs font-semibold text-ink">Password</label>
            <input
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              className="mt-1 w-full rounded-xl border border-line bg-cream/40 px-3.5 py-2.5 text-sm outline-none focus:border-brand focus:bg-white"
            />
          </div>
          <button
            type="submit"
            disabled={busy}
            className="flex w-full items-center justify-center gap-2 rounded-full bg-brand py-2.5 text-sm font-semibold text-white transition hover:bg-brand-dark disabled:opacity-60"
          >
            <ShieldCheck className="h-4 w-4 text-brand-accent" />
            {busy ? "Verifying role..." : "Sign in to Admin Dashboard"}
          </button>
        </form>

        <div className="mt-6 text-center text-xs text-ink-muted">
          <Link href="/" className="font-semibold text-brand hover:underline">
            ← Back to Twiggy Genie
          </Link>
        </div>
      </div>
    </div>
  );
}
