"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { CreditCard, ShieldCheck } from "lucide-react";
import { Navbar } from "@/components/Navbar";
import { useApp } from "@/components/AppProvider";
import { api } from "@/lib/api";
import { cn, formatINR } from "@/lib/utils";

interface PayRow {
  payment_id: string;
  order_id: string | null;
  gateway: string;
  gateway_payment_id: string | null;
  signature_verified: boolean;
  amount: number;
  currency: string;
  payment_method: string;
  status: string;
  failure_reason: string | null;
  created_at: string;
}

export default function PaymentsPage() {
  const { user, loadingAuth } = useApp();
  const [rows, setRows] = useState<PayRow[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!user) {
      setLoading(false);
      return;
    }
    api
      .listPayments()
      .then(setRows)
      .finally(() => setLoading(false));
  }, [user]);

  return (
    <div className="min-h-screen bg-cream">
      <Navbar />
      <main className="mx-auto max-w-5xl px-4 py-8 sm:px-6 lg:px-8">
        <h1 className="text-3xl font-bold tracking-tight text-ink">Payment History</h1>
        <p className="mt-1 text-sm text-ink-muted">
          Verified Razorpay transactions and Cash on Delivery records.
        </p>

        {loadingAuth || loading ? (
          <div className="py-16 text-center text-sm text-ink-muted">Loading payments...</div>
        ) : !user ? (
          <div className="mt-8 rounded-3xl border border-line bg-white p-10 text-center">
            <Link href="/auth" className="rounded-full bg-brand px-6 py-2.5 text-sm font-semibold text-white">
              Sign in
            </Link>
          </div>
        ) : rows.length === 0 ? (
          <div className="mt-8 rounded-3xl border border-line bg-white p-12 text-center shadow-soft">
            <CreditCard className="mx-auto h-10 w-10 text-ink-muted" />
            <h2 className="mt-3 text-lg font-bold text-ink">No payments yet</h2>
            <Link href="/checkout" className="mt-4 inline-flex rounded-full bg-brand px-6 py-2.5 text-sm font-semibold text-white">
              Go to Checkout
            </Link>
          </div>
        ) : (
          <div className="mt-6 space-y-3">
            {rows.map((p) => (
              <div
                key={p.payment_id}
                className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-line bg-white p-5 shadow-soft"
              >
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs font-bold text-ink">{p.payment_id}</span>
                    <span
                      className={cn(
                        "rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase",
                        p.status === "SUCCESS"
                          ? "bg-emerald-50 text-emerald-800 border border-emerald-200"
                          : p.status === "FAILED"
                          ? "bg-red-50 text-red-700 border border-red-200"
                          : p.status === "PENDING"
                          ? "bg-amber-50 text-amber-800 border border-amber-200"
                          : "bg-cream text-ink-muted border border-line"
                      )}
                    >
                      {p.status}
                    </span>
                    {p.signature_verified && (
                      <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-700">
                        <ShieldCheck className="h-3 w-3" />
                        Verified
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-xs text-ink-muted">
                    {p.payment_method.toUpperCase()} · {p.gateway.toUpperCase()}
                    {p.order_id && (
                      <>
                        {" · "}
                        <Link href={`/orders?id=${p.order_id}`} className="font-semibold text-brand hover:underline">
                          {p.order_id}
                        </Link>
                      </>
                    )}
                  </p>
                  {p.failure_reason && (
                    <p className="mt-1 text-[11px] text-red-700">{p.failure_reason}</p>
                  )}
                </div>
                <div className="text-right">
                  <p className="text-base font-bold text-ink">{formatINR(p.amount)}</p>
                  <p className="text-[11px] text-ink-muted">
                    {new Date(p.created_at).toLocaleString()}
                  </p>
                </div>
              </div>
            ))}
          </div>
        )}
      </main>
    </div>
  );
}
