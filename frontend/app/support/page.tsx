"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  CheckCircle2,
  HelpCircle,
  LifeBuoy,
  MessageSquare,
  Paperclip,
  RotateCcw,
  Search,
  Send,
  Sparkles,
  UserCheck,
  X,
} from "lucide-react";
import { Navbar } from "@/components/Navbar";
import { useApp } from "@/components/AppProvider";
import { API_BASE, api, getStoredToken, refundsApi, supportApi } from "@/lib/api";
import type { Order } from "@/types";
import { cn, formatINR } from "@/lib/utils";

const CATEGORIES = [
  { id: "late_delivery", label: "Late Delivery" },
  { id: "wrong_item", label: "Wrong Item Received" },
  { id: "missing_item", label: "Missing Item" },
  { id: "food_quality", label: "Food Quality Issue" },
  { id: "damaged_packaging", label: "Damaged Packaging" },
  { id: "payment_issue", label: "Payment Issue" },
  { id: "restaurant_issue", label: "Restaurant Issue" },
  { id: "other", label: "Other" },
];

const TICKET_STATUS_STYLE: Record<string, string> = {
  OPEN: "bg-sky-50 text-sky-800 border-sky-200",
  IN_PROGRESS: "bg-amber-50 text-amber-800 border-amber-200",
  WAITING_FOR_CUSTOMER: "bg-purple-50 text-purple-800 border-purple-200",
  RESOLVED: "bg-emerald-50 text-emerald-800 border-emerald-200",
  CLOSED: "bg-cream text-ink-muted border-line",
};

const REFUND_STATUS_STYLE: Record<string, string> = {
  REQUESTED: "bg-sky-50 text-sky-800 border-sky-200",
  UNDER_REVIEW: "bg-amber-50 text-amber-800 border-amber-200",
  APPROVED: "bg-indigo-50 text-indigo-800 border-indigo-200",
  PROCESSING: "bg-purple-50 text-purple-800 border-purple-200",
  COMPLETED: "bg-emerald-50 text-emerald-800 border-emerald-200",
  REJECTED: "bg-red-50 text-red-800 border-red-200",
};

const REFUND_STEPS = ["REQUESTED", "UNDER_REVIEW", "APPROVED", "PROCESSING", "COMPLETED"];

function PrivateAttachmentThumb({ url, filename }: { url: string; filename: string }) {
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    let created: string | null = null;
    const token = getStoredToken();
    fetch(`${API_BASE}${url}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    })
      .then((res) => {
        if (!res.ok) throw new Error("fetch failed");
        return res.blob();
      })
      .then((b) => {
        if (!active) return;
        created = URL.createObjectURL(b);
        setBlobUrl(created);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
      if (created) URL.revokeObjectURL(created);
    };
  }, [url]);

  if (failed) {
    return (
      <span className="inline-flex items-center gap-1 rounded-xl border border-line bg-cream px-2.5 py-1.5 text-[10px] text-ink-muted">
        <Paperclip className="h-3 w-3" /> {filename}
      </span>
    );
  }
  if (!blobUrl) {
    return <div className="h-14 w-14 animate-pulse rounded-xl bg-cream" />;
  }
  return (
    <a href={blobUrl} target="_blank" rel="noreferrer" title={filename}>
      <img
        src={blobUrl}
        alt={filename}
        className="h-14 w-14 rounded-xl border border-line object-cover transition hover:opacity-90"
      />
    </a>
  );
}

function SupportInner() {
  const searchParams = useSearchParams();
  const { user, showToast } = useApp();
  const [tab, setTab] = useState<"faqs" | "tickets" | "refunds">("faqs");

  // FAQs
  const [faqs, setFaqs] = useState<
    { faq_id: string; question: string; answer: string; category: string }[]
  >([]);
  const [faqQuery, setFaqQuery] = useState("");

  // User Orders (for real order selector)
  const [orders, setOrders] = useState<Order[]>([]);

  // Tickets
  const [tickets, setTickets] = useState<any[]>([]);
  const [tOrderId, setTOrderId] = useState("");
  const [tCat, setTCat] = useState("late_delivery");
  const [tDesc, setTDesc] = useState("");
  const [tRes, setTRes] = useState("");
  const [tFiles, setTFiles] = useState<File[]>([]);
  const [tPreviews, setTPreviews] = useState<string[]>([]);
  const [submittingTicket, setSubmittingTicket] = useState(false);
  const [lastCreatedTicketId, setLastCreatedTicketId] = useState<string | null>(null);
  const [activeTicket, setActiveTicket] = useState<any | null>(null);
  const [replyText, setReplyText] = useState("");
  const [uploadingExtra, setUploadingExtra] = useState(false);

  // Refunds
  const [refunds, setRefunds] = useState<any[]>([]);
  const [rOrderId, setROrderId] = useState("");
  const [rAmount, setRAmount] = useState("");
  const [rReason, setRReason] = useState("");
  const [rDesc, setRDesc] = useState("");
  const [confirmRefundOpen, setConfirmRefundOpen] = useState(false);
  const [submittingRefund, setSubmittingRefund] = useState(false);

  // Pre-fill from ?order_id=...
  useEffect(() => {
    const oid = searchParams?.get("order_id");
    if (oid) {
      setTOrderId(oid.toUpperCase());
      setROrderId(oid.toUpperCase());
      setTab("tickets");
    }
  }, [searchParams]);

  // Local image previews for new ticket
  useEffect(() => {
    const urls = tFiles.map((f) => URL.createObjectURL(f));
    setTPreviews(urls);
    return () => {
      urls.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [tFiles]);

  const loadFaqs = useCallback(async (q?: string) => {
    try {
      const res = await supportApi.faqs(q);
      setFaqs(res.faqs || []);
    } catch {
      // ignore
    }
  }, []);

  const loadUserSupport = useCallback(async () => {
    if (!user) return;
    try {
      const [tRes, rRes, oRes] = await Promise.all([
        supportApi.listTickets(),
        refundsApi.list(),
        api.listOrders().catch(() => [] as Order[]),
      ]);
      setTickets(tRes.tickets || []);
      setRefunds(rRes.refunds || []);
      setOrders(oRes || []);
    } catch {
      // ignore
    }
  }, [user]);

  useEffect(() => {
    loadFaqs();
  }, [loadFaqs]);

  useEffect(() => {
    if (user) loadUserSupport();
  }, [user, loadUserSupport]);

  const uploadAttachmentsToTicket = async (ticketId: string, files: File[]) => {
    const token = getStoredToken();
    for (const f of files) {
      const fd = new FormData();
      fd.append("file", f);
      const res = await fetch(
        `${API_BASE}/api/support/tickets/${encodeURIComponent(ticketId)}/attachments`,
        {
          method: "POST",
          headers: token ? { Authorization: `Bearer ${token}` } : {},
          body: fd,
        }
      );
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || `Failed to upload ${f.name}`);
      }
    }
  };

  const handleCreateTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingTicket) return;
    setSubmittingTicket(true);
    try {
      const created = await supportApi.createTicket({
        order_id: tOrderId.trim() || undefined,
        category: tCat,
        description: tDesc.trim(),
        preferred_resolution: tRes.trim(),
      });
      if (tFiles.length > 0 && created?.ticket_id) {
        try {
          await uploadAttachmentsToTicket(created.ticket_id, tFiles);
        } catch (err: unknown) {
          showToast(
            (err as { message?: string })?.message ||
              "Ticket created, but some attachments failed to upload.",
            "error"
          );
        }
      }
      setLastCreatedTicketId(created?.ticket_id || null);
      setTOrderId("");
      setTDesc("");
      setTRes("");
      setTFiles([]);
      showToast(`Support ticket ${created?.ticket_id || ""} created!`, "success");
      await loadUserSupport();
      if (created?.ticket_id) {
        setActiveTicket(await supportApi.getTicket(created.ticket_id));
      }
    } catch (err: unknown) {
      showToast((err as { message?: string })?.message || "Could not create ticket.", "error");
    } finally {
      setSubmittingTicket(false);
    }
  };

  const handleOpenTicket = async (id: string) => {
    try {
      setActiveTicket(await supportApi.getTicket(id));
    } catch {
      showToast("Could not load ticket details.", "error");
    }
  };

  const handleReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTicket || !replyText.trim()) return;
    try {
      await supportApi.replyTicket(activeTicket.ticket_id, replyText.trim());
      setReplyText("");
      await handleOpenTicket(activeTicket.ticket_id);
      showToast("Reply sent.", "success");
    } catch {
      showToast("Could not send reply.", "error");
    }
  };

  const handleUploadExtraAttachment = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (!activeTicket || files.length === 0) return;
    setUploadingExtra(true);
    try {
      await uploadAttachmentsToTicket(activeTicket.ticket_id, files);
      await handleOpenTicket(activeTicket.ticket_id);
      showToast("Attachment uploaded.", "success");
    } catch (err: unknown) {
      showToast((err as { message?: string })?.message || "Upload failed.", "error");
    } finally {
      setUploadingExtra(false);
      e.target.value = "";
    }
  };

  const handleConfirmRefund = async () => {
    if (submittingRefund) return;
    setSubmittingRefund(true);
    try {
      await refundsApi.create({
        order_id: rOrderId.trim().toUpperCase(),
        refund_amount: rAmount ? Number(rAmount) : undefined,
        refund_reason: rReason.trim(),
        description: rDesc.trim(),
      });
      setConfirmRefundOpen(false);
      setROrderId("");
      setRAmount("");
      setRReason("");
      setRDesc("");
      showToast("Refund request submitted for admin review.", "success");
      loadUserSupport();
    } catch (err: unknown) {
      showToast(
        (err as { message?: string })?.message || "Could not submit refund request.",
        "error"
      );
    } finally {
      setSubmittingRefund(false);
    }
  };

  const selectedRefundOrder = orders.find((o) => o.order_id === rOrderId.trim().toUpperCase());

  return (
    <div className="min-h-screen bg-cream">
      <Navbar />
      <main className="mx-auto max-w-5xl px-4 py-8 sm:px-6 lg:px-8">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="flex items-center gap-3">
            <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-brand text-brand-accent">
              <LifeBuoy className="h-5 w-5" />
            </span>
            <div>
              <h1 className="text-3xl font-bold tracking-tight text-ink">Help &amp; Support</h1>
              <p className="text-sm text-ink-muted">
                Knowledge base FAQs, complaint tickets &amp; verified refund requests.
              </p>
            </div>
          </div>
          <Link
            href="/chat?q=I%20need%20help%20with%20my%20recent%20order"
            className="inline-flex items-center gap-1.5 rounded-full bg-brand px-5 py-2.5 text-xs font-semibold text-white hover:bg-brand-dark"
          >
            <Sparkles className="h-3.5 w-3.5 text-brand-accent" />
            Ask Genie Assistant
          </Link>
        </div>

        {/* Tabs */}
        <div className="mt-6 flex flex-wrap gap-2">
          {(
            [
              { id: "faqs", label: "FAQs & Policies", icon: HelpCircle },
              { id: "tickets", label: `My Tickets (${tickets.length})`, icon: MessageSquare },
              { id: "refunds", label: `Refund Requests (${refunds.length})`, icon: RotateCcw },
            ] as const
          ).map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold transition",
                  tab === t.id
                    ? "bg-brand text-white"
                    : "border border-line bg-white text-ink-muted hover:text-ink"
                )}
              >
                <Icon className="h-3.5 w-3.5" />
                {t.label}
              </button>
            );
          })}
        </div>

        {/* FAQs */}
        {tab === "faqs" && (
          <section className="mt-6 space-y-4">
            <div className="relative max-w-md">
              <Search className="absolute left-3.5 top-2.5 h-4 w-4 text-ink-muted" />
              <input
                value={faqQuery}
                onChange={(e) => {
                  setFaqQuery(e.target.value);
                  loadFaqs(e.target.value);
                }}
                placeholder="Search FAQs (refunds, delivery, allergens)..."
                className="w-full rounded-full border border-line bg-white py-2 pl-10 pr-4 text-xs outline-none focus:border-brand"
              />
            </div>

            {faqs.length === 0 ? (
              <div className="rounded-3xl border border-line bg-white p-10 text-center text-xs text-ink-muted">
                No matching FAQs found. Try asking Genie or submitting a support ticket.
              </div>
            ) : (
              <div className="space-y-3">
                {faqs.map((f) => (
                  <article
                    key={f.faq_id}
                    className="rounded-2xl border border-line bg-white p-5 shadow-soft"
                  >
                    <span className="rounded-full bg-brand-accent-soft px-2.5 py-0.5 text-[10px] font-bold uppercase text-brand">
                      {f.category}
                    </span>
                    <h2 className="mt-2 text-sm font-bold text-ink">{f.question}</h2>
                    <p className="mt-1 text-xs leading-relaxed text-ink-muted">{f.answer}</p>
                  </article>
                ))}
              </div>
            )}
          </section>
        )}

        {/* TICKETS */}
        {tab === "tickets" && (
          <section className="mt-6">
            {!user ? (
              <div className="rounded-3xl border border-line bg-white p-10 text-center">
                <p className="text-sm text-ink-muted">
                  Sign in to submit or track support tickets.
                </p>
                <Link
                  href="/auth"
                  className="mt-4 inline-flex rounded-full bg-brand px-6 py-2 text-xs font-semibold text-white"
                >
                  Sign in
                </Link>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                <form
                  onSubmit={handleCreateTicket}
                  className="space-y-3 rounded-3xl border border-line bg-white p-6 shadow-card"
                >
                  <h2 className="text-base font-bold text-ink">Submit a Complaint / Ticket</h2>

                  {lastCreatedTicketId && (
                    <div className="flex items-center gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-900">
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                      <span>
                        Ticket <strong className="font-mono">{lastCreatedTicketId}</strong> submitted.
                        Our support team will respond shortly.
                      </span>
                    </div>
                  )}

                  {orders.length > 0 ? (
                    <select
                      value={tOrderId}
                      onChange={(e) => setTOrderId(e.target.value)}
                      className="w-full rounded-xl border border-line bg-cream/40 px-3 py-2 text-xs outline-none focus:border-brand"
                    >
                      <option value="">Select related order (optional)</option>
                      {orders.map((o) => (
                        <option key={o.order_id} value={o.order_id}>
                          {o.order_id} · {o.restaurant_name} · {formatINR(o.total)} ({o.status})
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      value={tOrderId}
                      onChange={(e) => setTOrderId(e.target.value)}
                      placeholder="Order ID (optional, e.g. ORD-XXXX)"
                      className="w-full rounded-xl border border-line bg-cream/40 px-3 py-2 text-xs outline-none focus:border-brand"
                    />
                  )}

                  <select
                    value={tCat}
                    onChange={(e) => setTCat(e.target.value)}
                    className="w-full rounded-xl border border-line bg-cream/40 px-3 py-2 text-xs outline-none focus:border-brand"
                  >
                    {CATEGORIES.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                  <textarea
                    required
                    minLength={10}
                    rows={3}
                    value={tDesc}
                    onChange={(e) => setTDesc(e.target.value)}
                    placeholder="Describe the issue clearly (at least 10 characters)..."
                    className="w-full rounded-xl border border-line bg-cream/40 p-3 text-xs outline-none focus:border-brand"
                  />
                  <input
                    value={tRes}
                    onChange={(e) => setTRes(e.target.value)}
                    placeholder="Preferred resolution (optional)"
                    className="w-full rounded-xl border border-line bg-cream/40 px-3 py-2 text-xs outline-none focus:border-brand"
                  />
                  <div>
                    <label className="text-[11px] font-medium text-ink-muted">
                      Supporting images (optional, JPEG/PNG/WebP, max 5 MB each)
                    </label>
                    <input
                      type="file"
                      multiple
                      accept="image/jpeg,image/png,image/webp"
                      onChange={(e) => setTFiles(Array.from(e.target.files || []))}
                      className="mt-1 w-full rounded-xl border border-line bg-cream/40 px-3 py-1.5 text-[11px]"
                    />
                    {tPreviews.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-2">
                        {tPreviews.map((u, idx) => (
                          <div key={u} className="relative">
                            <img
                              src={u}
                              alt={`Preview ${idx + 1}`}
                              className="h-14 w-14 rounded-xl border border-line object-cover"
                            />
                            <button
                              type="button"
                              aria-label="Remove image"
                              onClick={() =>
                                setTFiles((prev) => prev.filter((_, i) => i !== idx))
                              }
                              className="absolute -right-1.5 -top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-red-600 text-white"
                            >
                              <X className="h-3 w-3" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                  <button
                    type="submit"
                    disabled={submittingTicket}
                    className="w-full rounded-full bg-brand py-2.5 text-xs font-semibold text-white hover:bg-brand-dark disabled:opacity-50"
                  >
                    {submittingTicket ? "Submitting..." : "Submit Ticket"}
                  </button>
                </form>

                <div className="space-y-3">
                  {tickets.length === 0 ? (
                    <div className="rounded-3xl border border-line bg-white p-8 text-center text-xs text-ink-muted">
                      No support tickets submitted yet.
                    </div>
                  ) : (
                    tickets.map((t) => (
                      <div
                        key={t.ticket_id}
                        className={cn(
                          "rounded-2xl border bg-white p-4 shadow-soft transition",
                          activeTicket?.ticket_id === t.ticket_id
                            ? "border-brand"
                            : "border-line"
                        )}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-xs font-bold text-brand">
                            {t.ticket_id}
                          </span>
                          <span
                            className={cn(
                              "rounded-full border px-2.5 py-0.5 text-[10px] font-bold",
                              TICKET_STATUS_STYLE[t.status] || "bg-cream text-ink border-line"
                            )}
                          >
                            {t.status.replaceAll("_", " ")}
                          </span>
                        </div>
                        <p className="mt-1 text-xs font-semibold capitalize text-ink">
                          {t.category.replaceAll("_", " ")}
                          {t.order_id ? ` · ${t.order_id}` : ""}
                        </p>
                        <p className="mt-0.5 line-clamp-2 text-xs text-ink-muted">
                          {t.description}
                        </p>
                        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[10px] text-ink-muted">
                          <span>{new Date(t.created_at).toLocaleString()}</span>
                          {t.assigned_agent_id && (
                            <span className="inline-flex items-center gap-1 text-brand">
                              <UserCheck className="h-3 w-3" /> Assigned
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() => handleOpenTicket(t.ticket_id)}
                            className="text-[11px] font-semibold text-brand hover:underline"
                          >
                            Open Conversation →
                          </button>
                        </div>
                      </div>
                    ))
                  )}

                  {activeTicket && (
                    <div className="rounded-3xl border border-brand/25 bg-white p-4 shadow-card">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-xs font-bold text-ink">
                          Ticket <span className="font-mono">{activeTicket.ticket_id}</span> (
                          {activeTicket.status.replaceAll("_", " ")})
                        </p>
                        <label className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-line bg-cream px-2.5 py-1 text-[10px] font-semibold text-brand hover:border-brand/40">
                          <Paperclip className="h-3 w-3" />
                          {uploadingExtra ? "Uploading..." : "Add Image"}
                          <input
                            type="file"
                            multiple
                            accept="image/jpeg,image/png,image/webp"
                            onChange={handleUploadExtraAttachment}
                            className="hidden"
                          />
                        </label>
                      </div>

                      {activeTicket.attachments?.length > 0 && (
                        <div className="mt-2.5 flex flex-wrap gap-2">
                          {activeTicket.attachments.map((att: any) => (
                            <PrivateAttachmentThumb
                              key={att.attachment_id}
                              url={att.download_url}
                              filename={att.original_filename}
                            />
                          ))}
                        </div>
                      )}

                      <div className="mt-3 max-h-56 space-y-2 overflow-y-auto">
                        {(activeTicket.messages || []).map((m: any) => (
                          <div
                            key={m.message_id}
                            className={cn(
                              "rounded-xl px-3 py-2 text-xs",
                              m.sender_role === "customer"
                                ? "bg-brand text-white"
                                : "bg-cream text-ink"
                            )}
                          >
                            <div className="flex items-center justify-between text-[10px] opacity-75">
                              <span className="capitalize">{m.sender_role}</span>
                              <span>{new Date(m.created_at).toLocaleTimeString()}</span>
                            </div>
                            <p className="mt-0.5">{m.message}</p>
                          </div>
                        ))}
                      </div>
                      <form onSubmit={handleReply} className="mt-3 flex gap-2">
                        <input
                          value={replyText}
                          onChange={(e) => setReplyText(e.target.value)}
                          placeholder="Write a reply..."
                          className="flex-1 rounded-full border border-line px-3 py-1.5 text-xs outline-none focus:border-brand"
                        />
                        <button
                          type="submit"
                          aria-label="Send reply"
                          className="flex h-8 w-8 items-center justify-center rounded-full bg-brand text-brand-accent"
                        >
                          <Send className="h-3.5 w-3.5" />
                        </button>
                      </form>
                    </div>
                  )}
                </div>
              </div>
            )}
          </section>
        )}

        {/* REFUNDS */}
        {tab === "refunds" && (
          <section className="mt-6">
            {!user ? (
              <div className="rounded-3xl border border-line bg-white p-10 text-center">
                <p className="text-sm text-ink-muted">Sign in to request or track refunds.</p>
                <Link
                  href="/auth"
                  className="mt-4 inline-flex rounded-full bg-brand px-6 py-2 text-xs font-semibold text-white"
                >
                  Sign in
                </Link>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!rOrderId.trim() || !rReason.trim()) return;
                    setConfirmRefundOpen(true);
                  }}
                  className="space-y-3 rounded-3xl border border-line bg-white p-6 shadow-card"
                >
                  <h2 className="text-base font-bold text-ink">Request a Refund</h2>
                  <p className="text-[11px] text-ink-muted">
                    All refund requests are validated on the backend and require authorized
                    administrator approval. Online refunds are marked completed only after the
                    payment gateway confirms them.
                  </p>
                  {orders.length > 0 ? (
                    <select
                      required
                      value={rOrderId}
                      onChange={(e) => setROrderId(e.target.value)}
                      className="w-full rounded-xl border border-line bg-cream/40 px-3 py-2 text-xs outline-none focus:border-brand"
                    >
                      <option value="">Select an order</option>
                      {orders.map((o) => (
                        <option key={o.order_id} value={o.order_id}>
                          {o.order_id} · {o.restaurant_name} · {formatINR(o.total)} ({o.status})
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      required
                      value={rOrderId}
                      onChange={(e) => setROrderId(e.target.value)}
                      placeholder="Order ID (e.g. ORD-XXXX)"
                      className="w-full rounded-xl border border-line bg-cream/40 px-3 py-2 text-xs outline-none focus:border-brand"
                    />
                  )}
                  <input
                    type="number"
                    min={1}
                    max={selectedRefundOrder ? selectedRefundOrder.total : undefined}
                    step="0.01"
                    value={rAmount}
                    onChange={(e) => setRAmount(e.target.value)}
                    placeholder="Refund amount ₹ (blank = full order)"
                    className="w-full rounded-xl border border-line bg-cream/40 px-3 py-2 text-xs outline-none focus:border-brand"
                  />
                  <input
                    required
                    value={rReason}
                    onChange={(e) => setRReason(e.target.value)}
                    placeholder="Reason (e.g. Missing item, damaged packaging)"
                    className="w-full rounded-xl border border-line bg-cream/40 px-3 py-2 text-xs outline-none focus:border-brand"
                  />
                  <textarea
                    rows={2}
                    value={rDesc}
                    onChange={(e) => setRDesc(e.target.value)}
                    placeholder="Additional details (optional)"
                    className="w-full rounded-xl border border-line bg-cream/40 p-3 text-xs outline-none focus:border-brand"
                  />
                  <button
                    type="submit"
                    className="w-full rounded-full bg-brand py-2.5 text-xs font-semibold text-white hover:bg-brand-dark"
                  >
                    Review &amp; Submit Refund Request
                  </button>
                </form>

                <div className="space-y-3">
                  {refunds.length === 0 ? (
                    <div className="rounded-3xl border border-line bg-white p-8 text-center text-xs text-ink-muted">
                      No refund requests submitted yet.
                    </div>
                  ) : (
                    refunds.map((rf) => {
                      const stepIdx = REFUND_STEPS.indexOf(rf.status);
                      return (
                        <div
                          key={rf.refund_id}
                          className="rounded-2xl border border-line bg-white p-4 text-xs shadow-soft"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono font-bold text-brand">{rf.refund_id}</span>
                            <span
                              className={cn(
                                "rounded-full border px-2.5 py-0.5 text-[10px] font-bold",
                                REFUND_STATUS_STYLE[rf.status] || "bg-cream text-ink border-line"
                              )}
                            >
                              {rf.status.replaceAll("_", " ")}
                            </span>
                          </div>
                          <p className="mt-1 font-semibold text-ink">
                            Order <span className="font-mono">{rf.order_id}</span> ·{" "}
                            {formatINR(rf.refund_amount)}
                          </p>
                          <p className="mt-0.5 text-ink-muted">{rf.refund_reason}</p>

                          {rf.status !== "REJECTED" && stepIdx >= 0 && (
                            <div className="mt-3 flex items-center gap-1">
                              {REFUND_STEPS.map((st, idx) => (
                                <div key={st} className="flex-1">
                                  <div
                                    className={cn(
                                      "h-1.5 rounded-full",
                                      idx <= stepIdx ? "bg-brand" : "bg-line"
                                    )}
                                  />
                                </div>
                              ))}
                            </div>
                          )}

                          {rf.provider_refund_id && (
                            <p className="mt-2 font-mono text-[10px] text-ink-muted">
                              Provider Ref: {rf.provider_refund_id}
                            </p>
                          )}
                          {rf.review_note && (
                            <p className="mt-1.5 text-[11px] font-medium text-emerald-700">
                              Admin Note: {rf.review_note}
                            </p>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            )}
          </section>
        )}
      </main>

      {/* Refund Confirmation Modal */}
      {confirmRefundOpen && (
        <div
          className="fixed inset-0 z-[1200] flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-label="Confirm Refund Request"
        >
          <div className="w-full max-w-md rounded-3xl border border-line bg-white p-6 shadow-2xl">
            <h3 className="text-base font-bold text-ink">Confirm Refund Request</h3>
            <p className="mt-1 text-xs text-ink-muted">
              This submits a request for administrator review. No refund is approved or credited
              until verified by the backend and payment provider.
            </p>
            <div className="mt-4 space-y-1.5 rounded-2xl bg-cream p-3.5 text-xs">
              <div className="flex justify-between">
                <span className="text-ink-muted">Order ID</span>
                <span className="font-mono font-bold text-ink">{rOrderId.toUpperCase()}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-ink-muted">Requested amount</span>
                <span className="font-bold text-ink">
                  {rAmount
                    ? formatINR(Number(rAmount))
                    : selectedRefundOrder
                    ? `Full order (${formatINR(selectedRefundOrder.total)})`
                    : "Full eligible order"}
                </span>
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-ink-muted">Reason</span>
                <span className="text-right font-semibold text-ink">{rReason}</span>
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmRefundOpen(false)}
                className="rounded-full border border-line bg-cream px-4 py-2 text-xs font-semibold text-ink"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={submittingRefund}
                onClick={handleConfirmRefund}
                className="rounded-full bg-brand px-5 py-2 text-xs font-semibold text-white hover:bg-brand-dark disabled:opacity-50"
              >
                {submittingRefund ? "Submitting..." : "Confirm & Submit"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function SupportPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-cream text-sm text-ink-muted">
          Loading support center...
        </div>
      }
    >
      <SupportInner />
    </Suspense>
  );
}
