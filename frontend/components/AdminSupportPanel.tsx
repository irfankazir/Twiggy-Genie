"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  CheckCircle2,
  Image as ImageIcon,
  MessageSquare,
  RotateCcw,
  Search,
  Send,
  X,
  XCircle,
} from "lucide-react";
import { API_BASE, getStoredToken } from "@/lib/api";
import { cn, formatINR } from "@/lib/utils";

const TICKET_STATUSES = ["OPEN", "IN_PROGRESS", "WAITING_FOR_CUSTOMER", "RESOLVED", "CLOSED"];
const CATEGORIES = [
  "late_delivery",
  "wrong_item",
  "missing_item",
  "food_quality",
  "damaged_packaging",
  "payment_issue",
  "restaurant_issue",
  "other",
];

async function apiJson<T>(path: string, init?: RequestInit): Promise<T> {
  const token = getStoredToken();
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(init?.headers || {}),
    },
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.detail || `HTTP ${res.status}`);
  }
  return res.json();
}

export function AdminSupportPanel({ onToast }: { onToast: (msg: string) => void }) {
  const [tickets, setTickets] = useState<any[]>([]);
  const [refunds, setRefunds] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  // Filters & pagination for tickets
  const [section, setSection] = useState<"tickets" | "refunds">("tickets");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [sortDir, setSortDir] = useState<"desc" | "asc">("desc");
  const [page, setPage] = useState(1);
  const pageSize = 10;

  // Ticket detail modal
  const [activeTicket, setActiveTicket] = useState<any | null>(null);
  const [replyText, setReplyText] = useState("");
  const [assignAgent, setAssignAgent] = useState("");
  const [nextStatus, setNextStatus] = useState("IN_PROGRESS");

  // Refund review modal with confirmation
  const [activeRefund, setActiveRefund] = useState<any | null>(null);
  const [refundNote, setRefundNote] = useState("");
  const [pendingDecision, setPendingDecision] = useState<"APPROVED" | "REJECTED" | null>(null);
  const [providerRef, setProviderRef] = useState("");

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [tRes, rRes] = await Promise.all([
        apiJson<{ tickets: any[] }>("/api/support/tickets"),
        apiJson<{ refunds: any[] }>("/api/refunds"),
      ]);
      setTickets(tRes.tickets || []);
      setRefunds(rRes.refunds || []);
    } catch {
      onToast("Could not load support & refund data.");
    } finally {
      setLoading(false);
    }
  }, [onToast]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  // Live database statistics (zero hardcoded counts)
  const stats = useMemo(() => {
    return {
      open: tickets.filter((t) => t.status === "OPEN").length,
      inProgress: tickets.filter((t) => t.status === "IN_PROGRESS").length,
      waiting: tickets.filter((t) => t.status === "WAITING_FOR_CUSTOMER").length,
      resolved: tickets.filter((t) => t.status === "RESOLVED" || t.status === "CLOSED").length,
      pendingRefunds: refunds.filter((r) => ["REQUESTED", "UNDER_REVIEW", "PROCESSING"].includes(r.status)).length,
      completedRefunds: refunds.filter((r) => r.status === "COMPLETED").length,
    };
  }, [tickets, refunds]);

  const filteredTickets = useMemo(() => {
    let rows = [...tickets];
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      rows = rows.filter(
        (t) =>
          (t.ticket_id || "").toLowerCase().includes(q) ||
          (t.order_id || "").toLowerCase().includes(q)
      );
    }
    if (statusFilter) rows = rows.filter((t) => t.status === statusFilter);
    if (categoryFilter) rows = rows.filter((t) => t.category === categoryFilter);
    rows.sort((a, b) => {
      const ta = new Date(a.created_at).getTime();
      const tb = new Date(b.created_at).getTime();
      return sortDir === "desc" ? tb - ta : ta - tb;
    });
    return rows;
  }, [tickets, search, statusFilter, categoryFilter, sortDir]);

  const pagedTickets = filteredTickets.slice((page - 1) * pageSize, page * pageSize);
  const totalPages = Math.max(1, Math.ceil(filteredTickets.length / pageSize));

  const openTicket = async (id: string) => {
    try {
      const detail = await apiJson<any>(`/api/support/tickets/${encodeURIComponent(id)}`);
      setActiveTicket(detail);
      setNextStatus(detail.status);
      setAssignAgent(detail.assigned_agent_id || "");
    } catch {
      onToast("Could not load ticket details.");
    }
  };

  const sendReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTicket || !replyText.trim()) return;
    try {
      await apiJson(`/api/support/tickets/${encodeURIComponent(activeTicket.ticket_id)}/messages`, {
        method: "POST",
        body: JSON.stringify({ message: replyText.trim() }),
      });
      setReplyText("");
      await openTicket(activeTicket.ticket_id);
      await loadAll();
      onToast("Reply sent to customer.");
    } catch (err: unknown) {
      onToast((err as Error).message || "Failed to send reply.");
    }
  };

  const updateTicketStatus = async (status: string) => {
    if (!activeTicket) return;
    try {
      await apiJson(`/api/support/tickets/${encodeURIComponent(activeTicket.ticket_id)}/status`, {
        method: "PUT",
        body: JSON.stringify({ status, assigned_agent_id: assignAgent.trim() || undefined }),
      });
      await openTicket(activeTicket.ticket_id);
      await loadAll();
      onToast(`Ticket updated to ${status}.`);
    } catch (err: unknown) {
      onToast((err as Error).message || "Failed to update status.");
    }
  };

  const submitRefundDecision = async () => {
    if (!activeRefund || !pendingDecision) return;
    try {
      await apiJson(`/api/admin/refunds/${encodeURIComponent(activeRefund.refund_id)}/review`, {
        method: "PUT",
        body: JSON.stringify({
          decision: pendingDecision,
          review_note: refundNote.trim(),
          provider_refund_id: providerRef.trim() || undefined,
        }),
      });
      onToast(`Refund ${activeRefund.refund_id} marked ${pendingDecision}.`);
      setActiveRefund(null);
      setPendingDecision(null);
      setRefundNote("");
      setProviderRef("");
      await loadAll();
    } catch (err: unknown) {
      onToast((err as Error).message || "Refund review failed.");
    }
  };

  const viewAttachment = async (downloadUrl: string, filename: string) => {
    const token = getStoredToken();
    const res = await fetch(`${API_BASE}${downloadUrl}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) {
      onToast("Could not load attachment.");
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    window.open(url, "_blank", "noopener,noreferrer");
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    onToast(`Opened ${filename}`);
  };

  return (
    <div className="space-y-6">
      {/* Live KPI Cards */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
        {[
          { label: "Open Tickets", value: stats.open },
          { label: "In Progress", value: stats.inProgress },
          { label: "Waiting Customer", value: stats.waiting },
          { label: "Resolved / Closed", value: stats.resolved },
          { label: "Pending Refunds", value: stats.pendingRefunds },
          { label: "Completed Refunds", value: stats.completedRefunds },
        ].map((k) => (
          <div key={k.label} className="rounded-2xl border border-line bg-white p-4 shadow-soft">
            <p className="text-[11px] font-medium text-ink-muted">{k.label}</p>
            <p className="mt-1 text-xl font-bold text-ink">{loading ? "—" : k.value}</p>
          </div>
        ))}
      </div>

      {/* Section Switcher */}
      <div className="flex flex-wrap gap-2">
        <button
          onClick={() => setSection("tickets")}
          className={cn(
            "inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold transition",
            section === "tickets" ? "bg-brand text-white" : "border border-line bg-white text-ink-muted"
          )}
        >
          <MessageSquare className="h-3.5 w-3.5" />
          Customer Support Tickets ({tickets.length})
        </button>
        <button
          onClick={() => setSection("refunds")}
          className={cn(
            "inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold transition",
            section === "refunds" ? "bg-brand text-white" : "border border-line bg-white text-ink-muted"
          )}
        >
          <RotateCcw className="h-3.5 w-3.5" />
          Refund Requests ({refunds.length})
        </button>
      </div>

      {/* TICKETS SECTION */}
      {section === "tickets" && (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2.5">
            <div className="relative min-w-[200px] flex-1 max-w-sm">
              <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-ink-muted" />
              <input
                value={search}
                onChange={(e) => { setSearch(e.target.value); setPage(1); }}
                placeholder="Search Ticket ID or Order ID..."
                className="w-full rounded-xl border border-line bg-white py-2 pl-9 pr-3 text-xs outline-none focus:border-brand"
              />
            </div>
            <select
              value={statusFilter}
              onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }}
              className="rounded-xl border border-line bg-white px-3 py-2 text-xs outline-none"
            >
              <option value="">All Statuses</option>
              {TICKET_STATUSES.map((s) => (
                <option key={s} value={s}>{s.replaceAll("_", " ")}</option>
              ))}
            </select>
            <select
              value={categoryFilter}
              onChange={(e) => { setCategoryFilter(e.target.value); setPage(1); }}
              className="rounded-xl border border-line bg-white px-3 py-2 text-xs outline-none"
            >
              <option value="">All Categories</option>
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>{c.replaceAll("_", " ")}</option>
              ))}
            </select>
            <button
              onClick={() => setSortDir((d) => (d === "desc" ? "asc" : "desc"))}
              className="rounded-xl border border-line bg-white px-3 py-2 text-xs font-semibold text-ink"
            >
              Date: {sortDir === "desc" ? "Newest" : "Oldest"}
            </button>
          </div>

          <div className="overflow-x-auto rounded-3xl border border-line bg-white shadow-soft">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-line bg-cream/60 text-ink-muted">
                <tr>
                  <th className="px-4 py-3">Ticket ID</th>
                  <th className="px-4 py-3">Customer</th>
                  <th className="px-4 py-3">Order ID</th>
                  <th className="px-4 py-3">Category</th>
                  <th className="px-4 py-3">Date</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Agent</th>
                  <th className="px-4 py-3">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {pagedTickets.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-8 text-center text-ink-muted">
                      No matching support tickets.
                    </td>
                  </tr>
                ) : (
                  pagedTickets.map((t) => (
                    <tr key={t.ticket_id}>
                      <td className="px-4 py-3 font-mono font-bold text-brand">{t.ticket_id}</td>
                      <td className="px-4 py-3 font-mono text-[11px] text-ink-muted">{t.user_id}</td>
                      <td className="px-4 py-3 font-mono">{t.order_id || "—"}</td>
                      <td className="px-4 py-3 capitalize">{t.category.replaceAll("_", " ")}</td>
                      <td className="px-4 py-3 text-ink-muted">{new Date(t.created_at).toLocaleDateString("en-IN")}</td>
                      <td className="px-4 py-3">
                        <span className="rounded-full bg-brand-accent-soft px-2.5 py-0.5 text-[10px] font-bold text-brand">
                          {t.status.replaceAll("_", " ")}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-ink-muted">{t.assigned_agent_id || "Unassigned"}</td>
                      <td className="px-4 py-3">
                        <button
                          onClick={() => openTicket(t.ticket_id)}
                          className="rounded-full border border-brand/30 bg-white px-3 py-1 text-[11px] font-semibold text-brand hover:bg-brand hover:text-white"
                        >
                          Manage
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {totalPages > 1 && (
            <div className="flex items-center justify-end gap-2 text-xs">
              <button disabled={page <= 1} onClick={() => setPage((p) => p - 1)} className="rounded-lg border border-line bg-white px-3 py-1 disabled:opacity-40">
                Prev
              </button>
              <span className="text-ink-muted">Page {page} / {totalPages}</span>
              <button disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)} className="rounded-lg border border-line bg-white px-3 py-1 disabled:opacity-40">
                Next
              </button>
            </div>
          )}
        </div>
      )}

      {/* REFUNDS SECTION */}
      {section === "refunds" && (
        <div className="overflow-x-auto rounded-3xl border border-line bg-white shadow-soft">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-line bg-cream/60 text-ink-muted">
              <tr>
                <th className="px-4 py-3">Refund ID</th>
                <th className="px-4 py-3">Order ID</th>
                <th className="px-4 py-3">Customer</th>
                <th className="px-4 py-3">Amount</th>
                <th className="px-4 py-3">Reason</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Date</th>
                <th className="px-4 py-3">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {refunds.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-ink-muted">
                    No refund requests submitted yet.
                  </td>
                </tr>
              ) : (
                refunds.map((r) => (
                  <tr key={r.refund_id}>
                    <td className="px-4 py-3 font-mono font-bold text-brand">{r.refund_id}</td>
                    <td className="px-4 py-3 font-mono">{r.order_id}</td>
                    <td className="px-4 py-3 font-mono text-[11px] text-ink-muted">{r.user_id}</td>
                    <td className="px-4 py-3 font-bold text-ink">{formatINR(r.refund_amount)}</td>
                    <td className="px-4 py-3">{r.refund_reason}</td>
                    <td className="px-4 py-3">
                      <span className="rounded-full bg-brand-accent-soft px-2.5 py-0.5 text-[10px] font-bold text-brand">
                        {r.status}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-ink-muted">{new Date(r.created_at).toLocaleDateString("en-IN")}</td>
                    <td className="px-4 py-3">
                      <button
                        onClick={() => {
                          setActiveRefund(r);
                          setRefundNote(r.review_note || "");
                          setProviderRef(r.provider_refund_id || "");
                          setPendingDecision(null);
                        }}
                        className="rounded-full border border-brand/30 bg-white px-3 py-1 text-[11px] font-semibold text-brand hover:bg-brand hover:text-white"
                      >
                        Review
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* TICKET DETAIL MODAL */}
      {activeTicket && (
        <div className="fixed inset-0 z-[1200] flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]">
          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-3xl border border-line bg-white p-6 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-ink">Ticket {activeTicket.ticket_id}</h3>
                <p className="text-xs text-ink-muted">
                  Order: {activeTicket.order_id || "N/A"} · Category: {activeTicket.category.replaceAll("_", " ")}
                </p>
              </div>
              <button onClick={() => setActiveTicket(null)}><X className="h-4 w-4" /></button>
            </div>

            <div className="mt-4 rounded-2xl border border-line bg-cream/40 p-3.5 text-xs">
              <p className="font-semibold text-ink">Complaint Description</p>
              <p className="mt-1 text-ink-muted">{activeTicket.description}</p>
              {activeTicket.preferred_resolution && (
                <p className="mt-1.5 text-[11px] text-brand">Preferred resolution: {activeTicket.preferred_resolution}</p>
              )}
            </div>

            {activeTicket.attachments?.length > 0 && (
              <div className="mt-3">
                <p className="text-[11px] font-bold uppercase text-ink-muted">Attachments</p>
                <div className="mt-1.5 flex flex-wrap gap-2">
                  {activeTicket.attachments.map((a: any) => (
                    <button
                      key={a.attachment_id}
                      onClick={() => viewAttachment(a.download_url, a.original_filename)}
                      className="inline-flex items-center gap-1.5 rounded-full border border-line bg-cream px-3 py-1 text-[11px] font-semibold text-brand hover:border-brand/40"
                    >
                      <ImageIcon className="h-3.5 w-3.5" />
                      {a.original_filename}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-3">
              <input
                value={assignAgent}
                onChange={(e) => setAssignAgent(e.target.value)}
                placeholder="Assign Agent ID"
                className="rounded-xl border border-line px-3 py-2 text-xs outline-none"
              />
              <select
                value={nextStatus}
                onChange={(e) => setNextStatus(e.target.value)}
                className="rounded-xl border border-line px-3 py-2 text-xs outline-none"
              >
                {TICKET_STATUSES.map((s) => (
                  <option key={s} value={s}>{s.replaceAll("_", " ")}</option>
                ))}
              </select>
              <button
                onClick={() => updateTicketStatus(nextStatus)}
                className="rounded-xl bg-brand px-3 py-2 text-xs font-semibold text-white hover:bg-brand-dark"
              >
                Save Status / Assign
              </button>
            </div>

            <div className="mt-4 max-h-52 space-y-2 overflow-y-auto rounded-2xl border border-line p-3">
              {(activeTicket.messages || []).map((m: any) => (
                <div
                  key={m.message_id}
                  className={cn(
                    "rounded-xl px-3 py-2 text-xs",
                    m.sender_role === "customer" ? "bg-cream text-ink" : "bg-brand text-white"
                  )}
                >
                  <p className="text-[10px] opacity-75">{m.sender_role}</p>
                  <p>{m.message}</p>
                </div>
              ))}
            </div>

            <form onSubmit={sendReply} className="mt-3 flex gap-2">
              <input
                value={replyText}
                onChange={(e) => setReplyText(e.target.value)}
                placeholder="Reply to customer..."
                className="flex-1 rounded-full border border-line px-4 py-2 text-xs outline-none focus:border-brand"
              />
              <button type="submit" className="inline-flex items-center gap-1 rounded-full bg-brand px-4 py-2 text-xs font-semibold text-white">
                <Send className="h-3.5 w-3.5 text-brand-accent" />
                Reply
              </button>
            </form>
          </div>
        </div>
      )}

      {/* REFUND REVIEW MODAL WITH CONFIRMATION */}
      {activeRefund && (
        <div className="fixed inset-0 z-[1200] flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]">
          <div className="w-full max-w-md rounded-3xl border border-line bg-white p-6 shadow-2xl">
            <div className="flex items-start justify-between">
              <div>
                <h3 className="text-base font-bold text-ink">Review Refund {activeRefund.refund_id}</h3>
                <p className="text-xs text-ink-muted">
                  Order {activeRefund.order_id} · {formatINR(activeRefund.refund_amount)}
                </p>
              </div>
              <button onClick={() => setActiveRefund(null)}><X className="h-4 w-4" /></button>
            </div>

            <div className="mt-4 space-y-2 rounded-2xl border border-line bg-cream/40 p-3.5 text-xs">
              <p><strong>Reason:</strong> {activeRefund.refund_reason}</p>
              <p><strong>Status:</strong> {activeRefund.status}</p>
              <p><strong>Payment ID:</strong> {activeRefund.payment_id || "COD / Unrecorded"}</p>
              {activeRefund.provider_refund_id && (
                <p><strong>Provider Ref:</strong> {activeRefund.provider_refund_id}</p>
              )}
            </div>

            <div className="mt-4 space-y-2.5">
              <input
                value={refundNote}
                onChange={(e) => setRefundNote(e.target.value)}
                placeholder="Review note / rejection reason..."
                className="w-full rounded-xl border border-line px-3 py-2 text-xs outline-none focus:border-brand"
              />
              <input
                value={providerRef}
                onChange={(e) => setProviderRef(e.target.value)}
                placeholder="Provider refund reference (optional)"
                className="w-full rounded-xl border border-line px-3 py-2 text-xs outline-none focus:border-brand"
              />
            </div>

            {pendingDecision ? (
              <div className="mt-4 rounded-2xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950">
                <p className="font-bold">
                  Confirm marking refund as {pendingDecision}?
                </p>
                <div className="mt-2.5 flex justify-end gap-2">
                  <button onClick={() => setPendingDecision(null)} className="rounded-full border border-line bg-white px-3 py-1 font-semibold">
                    Cancel
                  </button>
                  <button onClick={submitRefundDecision} className="rounded-full bg-brand px-4 py-1 font-semibold text-white">
                    Confirm {pendingDecision}
                  </button>
                </div>
              </div>
            ) : (
              <div className="mt-5 flex justify-end gap-2">
                <button
                  onClick={() => setPendingDecision("REJECTED")}
                  className="inline-flex items-center gap-1 rounded-full border border-red-200 bg-red-50 px-4 py-2 text-xs font-semibold text-red-700"
                >
                  <XCircle className="h-3.5 w-3.5" />
                  Reject
                </button>
                <button
                  onClick={() => setPendingDecision("APPROVED")}
                  className="inline-flex items-center gap-1 rounded-full bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Approve
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
